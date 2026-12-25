import { flattenRecord, getByPath, matchFieldPattern } from "./flatten.mjs";

const EXPLICIT_PLACEHOLDERS = [
  { label: "[truncated]", re: /\[\s*(truncated|omitted|snipped|cut|elided|redacted|clipped|shortened|sequence omitted|content omitted)\s*\]/i },
  { label: "<truncated>", re: /<\s*(truncated|omitted|snipped|elided|redacted)\s*>/i },
  { label: "rest unchanged", re: /(?:\/\/|#|\/\*|<!--)\s*\.{0,3}\s*(rest|remaining|other|existing)\s+(unchanged|omitted|code|lines|content|sequence)/i },
  { label: "same as above", re: /\b(same as above|rest of (the )?(file|code|sequence|text|content)|remaining (lines|residues|characters|items) omitted)\b/i },
  { label: "中文省略占位", re: /(此处省略|其余略|以下略|略去.{0,10}(字|行|序列|内容)|完整(序列|代码|内容)略|同上略)/ }
];

const TRAILING_ELLIPSIS_RE = /(?:\.{3}|…{1,2})\s*$/;
const STANDALONE_ELLIPSIS_RE = /^\s*(?:\.{3}|…{1,2})\s*$/m;

function valueType(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function preview(v, max = 90) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s === undefined) return "undefined";
  const single = s.replace(/\r?\n/g, "\\n");
  return single.length > max ? single.slice(0, max - 1) + "…" : single;
}

/**
 * 提取字符串中长度 >= minLen 的连续非空白 token（如蛋白/DNA 序列、URL、哈希、长标识）
 */
export function extractLongTokens(text, minLen = 30) {
  if (typeof text !== "string" || text.length < minLen) return [];
  const matches = text.match(/\S+/g) || [];
  const seen = new Set();
  const out = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/^[(\[{"'`]+|[)\]}"'`,;.:]+$/g, "");
    if (cleaned.length >= minLen && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function isIgnored(fieldPath, ignorePatterns) {
  return ignorePatterns.some((p) => matchFieldPattern(fieldPath, p));
}

function isImmutable(fieldPath, immutablePatterns) {
  return immutablePatterns.some((p) => matchFieldPattern(fieldPath, p));
}

function findNewPlaceholder(beforeStr, afterStr) {
  for (const { label, re } of EXPLICIT_PLACEHOLDERS) {
    if (re.test(afterStr) && !re.test(beforeStr)) {
      const m = afterStr.match(re);
      return { label, matched: m ? m[0] : label };
    }
  }
  if (afterStr.length < beforeStr.length) {
    if (TRAILING_ELLIPSIS_RE.test(afterStr) && !TRAILING_ELLIPSIS_RE.test(beforeStr)) {
      return { label: "trailing ...", matched: afterStr.slice(-16) };
    }
    if (STANDALONE_ELLIPSIS_RE.test(afterStr) && !STANDALONE_ELLIPSIS_RE.test(beforeStr)) {
      return { label: "standalone ...", matched: "..." };
    }
  }
  return null;
}

function buildIndex(dataset, idField, side, findings) {
  const map = new Map();
  if (!idField) {
    for (let i = 0; i < dataset.records.length; i++) {
      map.set(`#${i + 1}`, dataset.records[i]);
    }
    return map;
  }

  for (const rec of dataset.records) {
    const rawId = getByPath(rec.value, idField);
    if (rawId === undefined || rawId === null || rawId === "") {
      findings.push({
        code: "MISSING_ID",
        severity: "error",
        side,
        rowId: `line:${rec.line}`,
        line: rec.line,
        field: idField,
        message: `${side} 第 ${rec.line} 行缺少主键字段 "${idField}"`
      });
      continue;
    }
    const key = String(rawId);
    if (map.has(key)) {
      findings.push({
        code: "DUPLICATE_ID",
        severity: "error",
        side,
        rowId: key,
        line: rec.line,
        field: idField,
        message: `${side} 存在重复主键 "${key}"（首次出现在第 ${map.get(key).line} 行，重复于第 ${rec.line} 行）`
      });
      continue;
    }
    map.set(key, rec);
  }
  return map;
}

/**
 * 对比 before / after 两份已解析数据集，返回结构化审计报告。
 */
export function auditDatasets(beforeDs, afterDs, options = {}) {
  const opts = {
    idField: options.idField || null,
    immutable: options.immutable || [],
    ignore: options.ignore || [],
    maxShrink: options.maxShrink ?? 0.25,
    minLen: options.minLen ?? 40,
    tokenLen: options.tokenLen ?? 30
  };

  const findings = [];

  for (const err of beforeDs.errors) {
    findings.push({
      code: "PARSE_ERROR",
      severity: "error",
      side: "before",
      rowId: `line:${err.line}`,
      line: err.line,
      field: "$",
      message: `before 第 ${err.line} 行解析异常：${err.message}`
    });
  }
  for (const err of afterDs.errors) {
    findings.push({
      code: "PARSE_ERROR",
      severity: "error",
      side: "after",
      rowId: `line:${err.line}`,
      line: err.line,
      field: "$",
      message: `after 第 ${err.line} 行解析异常：${err.message}`
    });
  }

  const beforeMap = buildIndex(beforeDs, opts.idField, "before", findings);
  const afterMap = buildIndex(afterDs, opts.idField, "after", findings);

  let matchedRows = 0;
  let droppedRows = 0;
  let addedRows = 0;

  for (const [key, beforeRec] of beforeMap.entries()) {
    const afterRec = afterMap.get(key);
    if (!afterRec) {
      droppedRows++;
      findings.push({
        code: "ROW_DROPPED",
        severity: "error",
        side: "after",
        rowId: key,
        line: beforeRec.line,
        field: "$",
        message: `记录 "${key}"（before 第 ${beforeRec.line} 行）在 after 中丢失`
      });
      continue;
    }

    matchedRows++;
    const beforeFlat = flattenRecord(beforeRec.value);
    const afterFlat = flattenRecord(afterRec.value);

    for (const [fieldPath, bVal] of beforeFlat.entries()) {
      if (isIgnored(fieldPath, opts.ignore)) continue;

      const immutable = isImmutable(fieldPath, opts.immutable);
      const hasAfter = afterFlat.has(fieldPath);
      const aVal = afterFlat.get(fieldPath);

      if (!hasAfter) {
        findings.push({
          code: immutable ? "IMMUTABLE_CHANGED" : "FIELD_DROPPED",
          severity: "error",
          side: "after",
          rowId: key,
          line: afterRec.line,
          field: fieldPath,
          before: preview(bVal),
          after: "<missing>",
          message: immutable
            ? `受保护字段 "${fieldPath}" 在 after 中被删除`
            : `字段 "${fieldPath}" 在 after 中缺失`
        });
        continue;
      }

      const bType = valueType(bVal);
      const aType = valueType(aVal);

      if (immutable) {
        if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
          findings.push({
            code: "IMMUTABLE_CHANGED",
            severity: "error",
            side: "after",
            rowId: key,
            line: afterRec.line,
            field: fieldPath,
            before: preview(bVal),
            after: preview(aVal),
            message: `受保护字段 "${fieldPath}" 发生变更`
          });
        }
        continue;
      }

      if (bVal !== null && bVal !== "" && (aVal === null || aVal === "")) {
        findings.push({
          code: "NULL_INTRODUCED",
          severity: "error",
          side: "after",
          rowId: key,
          line: afterRec.line,
          field: fieldPath,
          before: preview(bVal),
          after: aVal === null ? "null" : '""',
          message: `字段 "${fieldPath}" 从非空值变成了 ${aVal === null ? "null" : "空字符串"}`
        });
        continue;
      }

      if (bType !== aType) {
        findings.push({
          code: "TYPE_CHANGED",
          severity: "warn",
          side: "after",
          rowId: key,
          line: afterRec.line,
          field: fieldPath,
          before: `(${bType}) ${preview(bVal, 50)}`,
          after: `(${aType}) ${preview(aVal, 50)}`,
          message: `字段 "${fieldPath}" 类型从 ${bType} 变为 ${aType}`
        });
        continue;
      }

      if (bType === "string" && bVal !== aVal) {
        const placeholder = findNewPlaceholder(bVal, aVal);
        if (placeholder) {
          findings.push({
            code: "PLACEHOLDER_INJECTED",
            severity: "error",
            side: "after",
            rowId: key,
            line: afterRec.line,
            field: fieldPath,
            before: preview(bVal),
            after: preview(aVal),
            message: `字段 "${fieldPath}" 新增了疑似省略占位符（${placeholder.label}：${placeholder.matched}）`
          });
        }

        const longTokens = extractLongTokens(bVal, opts.tokenLen);
        const lostTokens = longTokens.filter((tok) => !aVal.includes(tok));
        if (lostTokens.length > 0) {
          findings.push({
            code: "LONG_TOKEN_LOST",
            severity: "error",
            side: "after",
            rowId: key,
            line: afterRec.line,
            field: fieldPath,
            before: preview(lostTokens[0], 70),
            after: preview(aVal, 70),
            message: `字段 "${fieldPath}" 丢失了 ${lostTokens.length} 个长连续片段（长度 >= ${opts.tokenLen}，首个：${preview(lostTokens[0], 40)}）`
          });
        }

        if (bVal.length >= opts.minLen && aVal.length < bVal.length) {
          const shrinkRatio = (bVal.length - aVal.length) / bVal.length;
          if (shrinkRatio >= opts.maxShrink) {
            const trimmedAfter = aVal.replace(/(?:\.{3}|…+)\s*$/, "").trimEnd();
            const isPrefixCut = trimmedAfter.length >= 12 && bVal.startsWith(trimmedAfter);
            const pct = Math.round(shrinkRatio * 100);
            findings.push({
              code: "SILENT_TRUNCATION",
              severity: isPrefixCut || shrinkRatio >= 0.5 ? "error" : "warn",
              side: "after",
              rowId: key,
              line: afterRec.line,
              field: fieldPath,
              before: `[${bVal.length} chars] ${preview(bVal, 60)}`,
              after: `[${aVal.length} chars] ${preview(aVal, 60)}`,
              message: isPrefixCut
                ? `字段 "${fieldPath}" 疑似被前缀硬截断：长度从 ${bVal.length} 缩至 ${aVal.length}（-${pct}%）`
                : `字段 "${fieldPath}" 长度大幅缩短：从 ${bVal.length} 缩至 ${aVal.length}（-${pct}%）`
            });
          }
        }
      }
    }
  }

  for (const [key, afterRec] of afterMap.entries()) {
    if (!beforeMap.has(key)) {
      addedRows++;
      findings.push({
        code: "ROW_ADDED",
        severity: "warn",
        side: "after",
        rowId: key,
        line: afterRec.line,
        field: "$",
        message: `after 第 ${afterRec.line} 行出现多余记录 "${key}"`
      });
    }
  }

  const bySeverity = { error: 0, warn: 0 };
  const byCode = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    byCode[f.code] = (byCode[f.code] || 0) + 1;
  }

  return {
    summary: {
      beforeRows: beforeDs.records.length,
      afterRows: afterDs.records.length,
      matchedRows,
      droppedRows,
      addedRows,
      totalFindings: findings.length,
      errors: bySeverity.error,
      warnings: bySeverity.warn,
      byCode
    },
    options: opts,
    findings
  };
}
