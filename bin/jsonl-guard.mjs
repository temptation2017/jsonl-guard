#!/usr/bin/env node
import { loadDataset } from "../src/parser.mjs";
import { auditDatasets } from "../src/checks.mjs";
import { formatTerminal, formatJson, formatMarkdown } from "../src/format.mjs";

const HELP = `jsonl-guard - 对比前后两份 JSONL/JSON/CSV 数据集，揪出静默截断、省略占位符、丢行与字段漂移

用法：
  jsonl-guard <before> <after> [选项]

选项：
  --id <field>             按主键字段对齐记录（支持点路径如 meta.id）；默认按行号对齐
  --immutable <f1,f2>      受保护字段列表（逗号分隔，支持 * 通配符），改动或缺失即报 ERROR
  --ignore <f1,f2>         忽略对比的字段列表（逗号分隔，支持 * 通配符）
  --max-shrink <0..1>      字符串缩短比例告警阈值，默认 0.25（缩短 25% 及以上）
  --min-len <n>            触发缩短检查的最短原始字符数，默认 40
  --token-len <n>          长连续片段丢失检查的最小 token 长度，默认 30
  --format <auto|jsonl|json|csv>  显式指定输入格式，默认按扩展名自动识别
  --json                   输出 JSON 报告
  --markdown               输出 Markdown 表格报告
  --max-issues <n>         最多展示多少条明细，默认 50
  --all                    展示全部明细
  --fail-on <error|warn|none>  何时返回退出码 1，默认 error
  --no-color               禁用终端颜色
  -h, --help               显示帮助

退出码：
  0  通过（未达到 --fail-on 级别）
  1  检出问题
  2  参数错误或文件读取失败
`;

function parseArgs(argv) {
  const positional = [];
  const opts = {
    idField: null,
    immutable: [],
    ignore: [],
    maxShrink: 0.25,
    minLen: 40,
    tokenLen: 30,
    inputFormat: "auto",
    outputFormat: "terminal",
    maxIssues: 50,
    failOn: "error",
    color: !process.env.NO_COLOR && Boolean(process.stdout.isTTY),
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.outputFormat = "json";
    } else if (arg === "--markdown") {
      opts.outputFormat = "markdown";
    } else if (arg === "--all") {
      opts.maxIssues = 0;
    } else if (arg === "--no-color") {
      opts.color = false;
    } else if (arg === "--id") {
      opts.idField = argv[++i];
    } else if (arg === "--immutable") {
      opts.immutable.push(...(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean));
    } else if (arg === "--ignore") {
      opts.ignore.push(...(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean));
    } else if (arg === "--max-shrink") {
      opts.maxShrink = Number(argv[++i]);
    } else if (arg === "--min-len") {
      opts.minLen = Number(argv[++i]);
    } else if (arg === "--token-len") {
      opts.tokenLen = Number(argv[++i]);
    } else if (arg === "--format") {
      opts.inputFormat = argv[++i];
    } else if (arg === "--max-issues") {
      opts.maxIssues = Number(argv[++i]);
    } else if (arg === "--fail-on") {
      opts.failOn = argv[++i];
    } else if (arg.startsWith("-")) {
      throw new Error(`未知选项：${arg}`);
    } else {
      positional.push(arg);
    }
  }

  return { positional, opts };
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`参数错误：${err.message}\n使用 --help 查看用法。`);
    process.exit(2);
  }

  const { positional, opts } = parsed;
  if (opts.help || positional.length === 0) {
    console.log(HELP);
    process.exit(opts.help ? 0 : 2);
  }
  if (positional.length !== 2) {
    console.error("请提供两个文件路径：jsonl-guard <before> <after>");
    process.exit(2);
  }
  if (Number.isNaN(opts.maxShrink) || opts.maxShrink <= 0 || opts.maxShrink >= 1) {
    console.error("--max-shrink 必须是 0 到 1 之间的小数，例如 0.25");
    process.exit(2);
  }
  if (!["error", "warn", "none"].includes(opts.failOn)) {
    console.error("--fail-on 仅支持 error、warn 或 none");
    process.exit(2);
  }

  let beforeDs;
  let afterDs;
  try {
    beforeDs = loadDataset(positional[0], opts.inputFormat);
    afterDs = loadDataset(positional[1], opts.inputFormat);
  } catch (err) {
    console.error(`读取文件失败：${err.message}`);
    process.exit(2);
  }

  const report = auditDatasets(beforeDs, afterDs, {
    idField: opts.idField,
    immutable: opts.immutable,
    ignore: opts.ignore,
    maxShrink: opts.maxShrink,
    minLen: opts.minLen,
    tokenLen: opts.tokenLen
  });

  if (opts.outputFormat === "json") {
    console.log(formatJson(report));
  } else if (opts.outputFormat === "markdown") {
    console.log(formatMarkdown(report, { maxIssues: opts.maxIssues }));
  } else {
    console.log(formatTerminal(report, { color: opts.color, maxIssues: opts.maxIssues }));
  }

  const failed =
    (opts.failOn === "error" && report.summary.errors > 0) ||
    (opts.failOn === "warn" && report.summary.totalFindings > 0);
  process.exit(failed ? 1 : 0);
}

main();
