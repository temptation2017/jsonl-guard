function paint(code, text, useColor) {
  return useColor ? "\x1b[" + code + "m" + text + "\x1b[0m" : text;
}

export function formatTerminal(report, { color = true, maxIssues = 50 } = {}) {
  const { summary, findings } = report;
  const lines = [];

  lines.push(paint("1", "jsonl-guard 数据完整性审计报告", color));
  lines.push(
    `记录数：before ${summary.beforeRows} -> after ${summary.afterRows}（匹配 ${summary.matchedRows}，丢失 ${summary.droppedRows}，新增 ${summary.addedRows}）`
  );

  if (summary.totalFindings === 0) {
    lines.push(paint("32", "✓ 未发现静默截断、省略占位符、丢行或字段异常。", color));
    return lines.join("\n");
  }

  const errBadge = paint("31", `${summary.errors} 个错误`, color);
  const warnBadge = paint("33", `${summary.warnings} 个警告`, color);
  lines.push(`检出问题：${summary.totalFindings} 项（${errBadge}，${warnBadge}）`);

  const codeParts = Object.entries(summary.byCode)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}=${v}`);
  lines.push(`规则分布：${codeParts.join(", ")}`);
  lines.push("");

  const shown = maxIssues > 0 ? findings.slice(0, maxIssues) : findings;
  for (const f of shown) {
    const sev =
      f.severity === "error"
        ? paint("31", "ERROR", color)
        : paint("33", "WARN ", color);
    const loc = `[${f.rowId} | line ${f.line}] ${f.field}`;
    lines.push(`${sev} ${paint("36", f.code, color)} ${loc}`);
    lines.push(`      ${f.message}`);
    if (f.before !== undefined) {
      lines.push(`      before: ${f.before}`);
    }
    if (f.after !== undefined) {
      lines.push(`      after : ${f.after}`);
    }
  }

  if (shown.length < findings.length) {
    lines.push("");
    lines.push(
      paint(
        "2",
        `… 其余 ${findings.length - shown.length} 项已折叠，传入 --all 或增大 --max-issues 查看全部。`,
        color
      )
    );
  }

  return lines.join("\n");
}

export function formatJson(report) {
  return JSON.stringify(report, null, 2);
}

function escapeMd(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function formatMarkdown(report, { maxIssues = 50 } = {}) {
  const { summary, findings } = report;
  const lines = [];
  lines.push("## jsonl-guard 数据完整性审计报告");
  lines.push("");
  lines.push(
    "- **记录数**：before `" + summary.beforeRows + "` → after `" + summary.afterRows + "`（匹配 " + summary.matchedRows + "，丢失 " + summary.droppedRows + "，新增 " + summary.addedRows + "）"
  );
  lines.push(
    "- **检出结果**：" + (summary.totalFindings === 0 ? "✅ 通过（0 项问题）" : `❌ ${summary.errors} 个错误，⚠️ ${summary.warnings} 个警告`)
  );

  if (findings.length === 0) {
    return lines.join("\n");
  }

  lines.push("");
  lines.push("| 级别 | 规则 | 记录 / 行号 | 字段 | 说明 |");
  lines.push("| --- | --- | --- | --- | --- |");

  const shown = maxIssues > 0 ? findings.slice(0, maxIssues) : findings;
  for (const f of shown) {
    const badge = f.severity === "error" ? "❌ ERROR" : "⚠️ WARN";
    lines.push(
      "| " + badge + " | `" + escapeMd(f.code) + "` | " + escapeMd(f.rowId) + " (L" + f.line + ") | `" + escapeMd(f.field) + "` | " + escapeMd(f.message) + " |"
    );
  }

  if (shown.length < findings.length) {
    lines.push("");
    lines.push("> 其余 " + (findings.length - shown.length) + " 项未展开，使用 `--all` 输出完整清单。");
  }

  return lines.join("\n");
}
