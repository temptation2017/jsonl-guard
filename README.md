# jsonl-guard

零依赖 Node.js 命令行工具：对比处理前后的两份 **JSONL / JSON / CSV** 数据集，专门揪出大模型清洗、格式转换或脚本流水线中常见的**静默数据损坏**——例如把长序列悄悄替换成 `[omitted]` / `...`、`// rest unchanged`、前缀硬截断、丢行、字段变空或受保护字段被改写。

适合在 SFT（微调）数据清洗、批量改写、结构化抽取与 CI 数据门禁中，作为落盘前的最后一道本地核对。

## 特性

- **零依赖、纯本地**：仅需 Node.js >= 18，不联网、不上传数据。
- **多格式支持**：自动识别 `.jsonl` / `.ndjson`、`.json`（数组）和 `.csv`（支持引号、转义与跨行单元格）。
- **嵌套对话开箱即用**：自动展开 OpenAI / Anthropic 风格的 `messages[i].content` 等嵌套结构。
- **三类输出**：终端可读报告（支持颜色 / `--no-color`）、`--json`（流水线集成）、`--markdown`（适合贴进 PR 评论）。
- **退出码门禁**：通过返回 `0`，检出问题返回 `1`，参数或读取错误返回 `2`。

## 安装与运行

```bash
git clone https://github.com/temptation2017/jsonl-guard.git
cd jsonl-guard

# 直接运行内置示例
node bin/jsonl-guard.mjs examples/sft-before.jsonl examples/sft-after.jsonl --id id

# 可选：全局链接为 jsonl-guard 命令
npm link
jsonl-guard before.jsonl after.jsonl --id id
```

## 常用用法

```bash
# 1. 按主键 id 对比 SFT 对话数据集
jsonl-guard raw.jsonl cleaned.jsonl --id id

# 2. 指定不可变字段（支持点路径与 * 通配符）并忽略时间戳字段
jsonl-guard before.jsonl after.jsonl \
  --id id \
  --immutable "messages[0].content,metadata.sequence" \
  --ignore "updated_at,meta.model"

# 3. 对比 CSV 并输出 Markdown 报告
jsonl-guard examples/catalog-before.csv examples/catalog-after.csv \
  --id sku --immutable spec_url --markdown

# 4. 严格门禁（出现任意警告也返回退出码 1）并输出 JSON
jsonl-guard before.jsonl after.jsonl --id id --fail-on warn --json
```

## 命令行选项

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `--id <field>` | 按行号对齐 | 主键字段名，支持嵌套路径如 `meta.id` |
| `--immutable <f1,f2>` | 无 | 受保护字段（逗号分隔，支持 `*` 通配符），改动或删除即报 `ERROR` |
| `--ignore <f1,f2>` | 无 | 跳过检查的字段（逗号分隔，支持 `*` 通配符） |
| `--max-shrink <0..1>` | `0.25` | 字符串缩短比例阈值（默认缩短 ≥ 25% 触发） |
| `--min-len <n>` | `40` | 触发缩短检查的最小原始字符长度 |
| `--token-len <n>` | `30` | 长连续非空白片段丢失检查的最小 token 长度 |
| `--format <type>` | `auto` | 显式指定格式：`auto` / `jsonl` / `json` / `csv` |
| `--json` | 关闭 | 输出 JSON 报告 |
| `--markdown` | 关闭 | 输出 Markdown 表格报告 |
| `--max-issues <n>` | `50` | 最多展示多少条明细 |
| `--all` | 关闭 | 展示全部明细 |
| `--fail-on <level>` | `error` | 返回退出码 `1` 的级别：`error` / `warn` / `none` |
| `--no-color` | 自动 | 关闭终端 ANSI 颜色 |

## 检查规则一览

| 规则码 | 级别 | 检查内容 |
| --- | --- | --- |
| `PARSE_ERROR` | ERROR | JSONL/JSON 解析失败或 CSV 列数异常、引号未闭合 |
| `MISSING_ID` / `DUPLICATE_ID` | ERROR | 缺少 `--id` 指定主键或存在重复主键 |
| `ROW_DROPPED` / `ROW_ADDED` | ERROR / WARN | 记录丢失或出现未预期的多余记录 |
| `IMMUTABLE_CHANGED` | ERROR | `--immutable` 指定的字段被修改或删除 |
| `PLACEHOLDER_INJECTED` | ERROR | `after` 新增了 `before` 中不存在的省略占位符（如 `[omitted]`、`// rest unchanged`、尾部 `...`、`此处省略`） |
| `LONG_TOKEN_LOST` | ERROR | 长度 ≥ `--token-len` 的连续非空白片段（如蛋白/DNA 序列、URL、哈希、长标识）在 `after` 中丢失 |
| `SILENT_TRUNCATION` | ERROR / WARN | 原长度 ≥ `--min-len` 的字段大幅变短或被前缀硬截断 |
| `FIELD_DROPPED` | ERROR | 原有字段在 `after` 中缺失 |
| `NULL_INTRODUCED` | ERROR | 非空字段变成 `null` 或空字符串 `""` |
| `TYPE_CHANGED` | WARN | 字段值类型发生变化（例如 `number` 变成 `string`） |

## 示例输出

运行内置 SFT 示例（数据均为虚构）：

```bash
node bin/jsonl-guard.mjs examples/sft-before.jsonl examples/sft-after.jsonl --id id --no-color
```

```text
jsonl-guard 数据完整性审计报告
记录数：before 5 -> after 4（匹配 4，丢失 1，新增 0）
检出问题：11 项（11 个错误，0 个警告）
规则分布：PLACEHOLDER_INJECTED=3, LONG_TOKEN_LOST=3, SILENT_TRUNCATION=3, NULL_INTRODUCED=1, ROW_DROPPED=1

ERROR PLACEHOLDER_INJECTED [seq-001 | line 1] messages[1].content
      字段 "messages[1].content" 新增了疑似省略占位符（[truncated]：[sequence omitted]）
ERROR LONG_TOKEN_LOST [seq-001 | line 1] messages[1].content
      字段 "messages[1].content" 丢失了 1 个长连续片段（长度 >= 30，首个：MKWVTFISLLFLFSSAYSRGVFRRDAHKSEVAHRFKDLG…）
ERROR PLACEHOLDER_INJECTED [seq-002 | line 2] messages[1].content
      字段 "messages[1].content" 新增了疑似省略占位符（rest unchanged：// ... rest unchanged）
ERROR NULL_INTRODUCED [seq-003 | line 3] messages[1].content
      字段 "messages[1].content" 从非空值变成了 空字符串
ERROR ROW_DROPPED [seq-005 | line 5] $
      记录 "seq-005"（before 第 5 行）在 after 中丢失
```

## 运行测试

```bash
npm test
```

## 限制与后续可改进点

- 当前按整文件读入内存处理，适合万级到十万级常规文本数据集；GB 级超大语料后续可改为流式读取。
- 未指定 `--id` 时按记录顺序对齐，若中间发生插删行会产生错位连锁提示，建议尽量配合 `--id` 使用。
- 后续可增加：自定义正则保留规则（如要求所有代码块、数字或 FASTA 序列严格一致）、HTML 报告导出，以及对比整个目录内同名分片文件。

## License

MIT
