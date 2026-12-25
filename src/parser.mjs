import { readFileSync } from "node:fs";
import { extname } from "node:path";

/**
 * 去掉 UTF-8 BOM
 */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * 解析 RFC 4180 CSV 文本为对象数组
 */
export function parseCsv(rawText) {
  const text = stripBom(rawText);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") lineNum++;
        field += ch;
      }
    } else if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += ch;
      }
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        rows.push({ line: rowStartLine, cells: row });
      }
      row = [];
      lineNum++;
      rowStartLine = lineNum;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") {
      rows.push({ line: rowStartLine, cells: row });
    }
  }

  const errors = [];
  if (inQuotes) {
    errors.push({ line: rowStartLine, message: "CSV 存在未闭合的双引号" });
  }

  if (rows.length === 0) {
    return { format: "csv", records: [], errors };
  }

  const headers = rows[0].cells.map((h) => h.trim());
  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const { line, cells } = rows[r];
    if (cells.length !== headers.length) {
      errors.push({
        line,
        message: `列数不匹配：表头 ${headers.length} 列，本行 ${cells.length} 列`
      });
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = cells[c] ?? "";
    }
    records.push({ line, value: obj });
  }

  return { format: "csv", records, errors };
}

/**
 * 解析 JSONL / NDJSON 文本
 */
export function parseJsonl(rawText) {
  const text = stripBom(rawText);
  const lines = text.split(/\r?\n/);
  const records = [];
  const errors = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      records.push({ line: i + 1, value: parsed });
    } catch (err) {
      errors.push({ line: i + 1, message: `JSON 解析失败：${err.message}` });
    }
  }

  return { format: "jsonl", records, errors };
}

/**
 * 解析 JSON 数组文本
 */
export function parseJsonArray(rawText) {
  const text = stripBom(rawText);
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      return {
        format: "json",
        records: [],
        errors: [{ line: 1, message: "JSON 顶层不是数组；若每行一条记录请使用 .jsonl 格式" }]
      };
    }
    return {
      format: "json",
      records: parsed.map((value, idx) => ({ line: idx + 1, value })),
      errors: []
    };
  } catch (err) {
    return {
      format: "json",
      records: [],
      errors: [{ line: 1, message: `JSON 解析失败：${err.message}` }]
    };
  }
}

export function detectFormat(filePath, explicitFormat) {
  if (explicitFormat && explicitFormat !== "auto") {
    return explicitFormat.toLowerCase();
  }
  const ext = extname(filePath).toLowerCase();
  if (ext === ".csv") return "csv";
  if (ext === ".json") return "json";
  return "jsonl";
}

export function loadDataset(filePath, explicitFormat = "auto") {
  const raw = readFileSync(filePath, "utf8");
  const fmt = detectFormat(filePath, explicitFormat);
  if (fmt === "csv") return parseCsv(raw);
  if (fmt === "json") return parseJsonArray(raw);
  return parseJsonl(raw);
}
