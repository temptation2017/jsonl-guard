import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { parseCsv, parseJsonl, parseJsonArray } from "../src/parser.mjs";
import { flattenRecord, getByPath, matchFieldPattern } from "../src/flatten.mjs";
import { auditDatasets, extractLongTokens } from "../src/checks.mjs";
import { formatMarkdown } from "../src/format.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");
const binPath = join(rootDir, "bin", "jsonl-guard.mjs");

test("parseJsonl: parses valid lines and records malformed lines", () => {
  const ds = parseJsonl('{"id":"1","text":"ok"}\n\n{bad json}\n{"id":"2","text":"ok2"}');
  assert.equal(ds.records.length, 2);
  assert.equal(ds.errors.length, 1);
  assert.equal(ds.errors[0].line, 3);
});

test("parseCsv: handles quoted commas, escaped quotes, and multiline cells", () => {
  const csv = 'id,note\n1,"hello, ""world"""\n2,"line1\nline2"\n';
  const ds = parseCsv(csv);
  assert.equal(ds.errors.length, 0);
  assert.equal(ds.records.length, 2);
  assert.equal(ds.records[0].value.note, 'hello, "world"');
  assert.equal(ds.records[1].value.note, "line1\nline2");
});

test("parseJsonArray: rejects non-array root", () => {
  const ds = parseJsonArray('{"a":1}');
  assert.equal(ds.errors.length, 1);
  assert.equal(ds.records.length, 0);
});

test("flattenRecord & helpers: flattens chat messages and matches wildcards", () => {
  const flat = flattenRecord({ id: "a", messages: [{ role: "user", content: "hi" }] });
  assert.equal(flat.get("id"), "a");
  assert.equal(flat.get("messages[0].content"), "hi");
  assert.equal(getByPath({ meta: { id: "x1" } }, "meta.id"), "x1");
  assert.equal(matchFieldPattern("messages[0].content", "messages[*].content"), true);
  assert.equal(matchFieldPattern("messages[0].role", "messages[*].content"), false);
});

test("extractLongTokens: finds long contiguous sequences and URLs", () => {
  const seq = "MKWVTFISLLFLFSSAYSRGVFRRDAHKSEVAHRFKDLGE";
  const tokens = extractLongTokens(`Sequence: ${seq}, done.`, 30);
  assert.deepEqual(tokens, [seq]);
});

test("auditDatasets: detects placeholder, lost sequence, silent truncation, dropped row, nullified field", () => {
  const before = parseJsonl([
    JSON.stringify({ id: "1", seq: "MKWVTFISLLFLFSSAYSRGVFRRDAHKSEVAHRFKDLGE", body: "A".repeat(100) }),
    JSON.stringify({ id: "2", seq: "ok", body: "non-empty content" }),
    JSON.stringify({ id: "3", seq: "ok", body: "will be dropped" })
  ].join("\n"));

  const after = parseJsonl([
    JSON.stringify({ id: "1", seq: "[omitted]", body: "A".repeat(30) + "..." }),
    JSON.stringify({ id: "2", seq: "ok", body: null })
  ].join("\n"));

  const report = auditDatasets(before, after, { idField: "id" });
  const codes = new Set(report.findings.map((f) => f.code));
  assert.ok(codes.has("PLACEHOLDER_INJECTED"));
  assert.ok(codes.has("LONG_TOKEN_LOST"));
  assert.ok(codes.has("SILENT_TRUNCATION"));
  assert.ok(codes.has("NULL_INTRODUCED"));
  assert.ok(codes.has("ROW_DROPPED"));
  assert.equal(report.summary.droppedRows, 1);
});

test("auditDatasets: enforces --immutable and respects --ignore", () => {
  const before = parseJsonl(JSON.stringify({ id: "1", label: "positive", updated_at: "2026-01-01" }));
  const after = parseJsonl(JSON.stringify({ id: "1", label: "negative", updated_at: "" }));

  const report = auditDatasets(before, after, {
    idField: "id",
    immutable: ["label"],
    ignore: ["updated_at"]
  });

  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].code, "IMMUTABLE_CHANGED");
  assert.equal(report.findings[0].field, "label");
});

test("auditDatasets: catches duplicate IDs and type changes", () => {
  const before = parseJsonl('{"id":"1","score":10}\n{"id":"1","score":20}');
  const after = parseJsonl('{"id":"1","score":"10"}');

  const report = auditDatasets(before, after, { idField: "id" });
  const codes = report.findings.map((f) => f.code);
  assert.ok(codes.includes("DUPLICATE_ID"));
  assert.ok(codes.includes("TYPE_CHANGED"));
});

test("auditDatasets: clean dataset produces zero findings and clean markdown", () => {
  const data = parseJsonl('{"id":"1","text":"这是一段正常的中文测试样本，长度适中且没有被截断。"}');
  const report = auditDatasets(data, data, { idField: "id" });
  assert.equal(report.summary.totalFindings, 0);
  const md = formatMarkdown(report);
  assert.ok(md.includes("通过"));
});

test("CLI: returns exit code 1 on examples/sft and outputs valid JSON with --json", () => {
  let exitCode = 0;
  let stdout = "";
  try {
    stdout = execFileSync(process.execPath, [
      binPath,
      join(rootDir, "examples", "sft-before.jsonl"),
      join(rootDir, "examples", "sft-after.jsonl"),
      "--id", "id",
      "--json"
    ], { encoding: "utf8" });
  } catch (err) {
    exitCode = err.status;
    stdout = err.stdout;
  }
  assert.equal(exitCode, 1);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.summary.beforeRows, 5);
  assert.equal(parsed.summary.afterRows, 4);
  assert.ok(parsed.summary.errors >= 5);
});

test("CLI: supports CSV with --immutable and --fail-on none returns exit code 0", () => {
  const stdout = execFileSync(process.execPath, [
    binPath,
    join(rootDir, "examples", "catalog-before.csv"),
    join(rootDir, "examples", "catalog-after.csv"),
    "--id", "sku",
    "--immutable", "spec_url",
    "--fail-on", "none",
    "--markdown"
  ], { encoding: "utf8" });
  assert.ok(stdout.includes("IMMUTABLE_CHANGED"));
  assert.ok(stdout.includes("PLACEHOLDER_INJECTED"));
});
