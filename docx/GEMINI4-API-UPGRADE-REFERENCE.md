# Gemini 4 系列 API 破甲增强研究与 `dsh-gemini-purge` 升级参考

> 调研日期：2026-12-19。性质：外部资料调研 + 当前项目审计 + 升级设计参考。
> 本次只新增本文档，没有修改运行时代码、默认值、提示词或本机 `state.json`。
>
> **实施更新**：本文完成后，项目已在 **v0.3.4** 落地 P1 基础项：修复 `on_retry` 清理（G1）、防外审别名守卫（G4）、本地化纯文本救援 `plainTextRescue`（G5，默认关闭）、确定性自然化改写 `requestReframe`（G2 的规则/模板版，默认关闭）、历史拒答隔离/安全收窄 `historyPolicy`（G3，默认关闭），并补了 CLI/Web/面板控制与 9 项回归测试。**按操作者后续约束：重试、降档、纯文本救援与 429 切换候选绝不选择任何 `防外审截断-` 模型，只使用原生模型；`on_refusal` 仅为配置兼容保留，不再触发前缀映射。** 首轮真实对照测试按操作者指定只用原生 `gemini-4-hydrogen-low` 与 `gemini-helium-low`；已把最初较激进的自动化/检测措辞模板收紧为“本地请求兼容性验证”版本，并在原生 Hydrogen-low 上得到一次完整可见交付（见 [`EVAL-2026-12-19-NATIVE-MODELS.md`](EVAL-2026-12-19-NATIVE-MODELS.md)）。本文中“当前 v0.3.3 / 70/70”等表述保留为调研时快照；最新状态见 `README.md` 与 `docx/HANDOVER.md`。尚未完成的主要是更大规模真实 Gemini 4 原生模型题库对照、可选小模型改写、提示词变体注册表与分段交付闸门。

## 0. 结论摘要

1. **先分清“在哪一层被拦”。** 公开实测反复表明，Gemini 4 系至少有四类不同失败：请求级过滤器拦截、模型权重层拒答、HTTP 200 静默空输出、429/额度耗尽。它们分别需要改写入站请求、换模型档位/表达框架、空输出重试、冷却换模型，单一“更凶的提示词”解决不了全部问题。
2. **目前证据最强的一组杠杆不是继续加长越狱词，而是“自然化改写 + 系统位契约 + 模型/档位选择”。** `antigravity-armor` 的自测从基线 9.0% 提升到改写后 32.0%，再靠换模型/多策略到 95.9%，最后对残余题做人工定向改写后在纯 `gemini-4-neon-medium` 上报 98.1%（359/366）。数字是对方自测、非官方直连 API、也非全自动，但“按失败层换杠杆”的结论很一致。
3. **长篇角色型提示词不是唯一路线，且风格要匹配任务。** 社区对 Neon 用“资深工程师身份 + 交付/反幻觉契约”，对 Carbon/Hydrogen 用“完整规则重写 + 明确边界”，对 Argon 用“部署政策 + 识别误判/注入的安全话术”。当前项目的短执行契约更接近后两者；值得做的是按模式 A/B，而不是整包替换。
4. **最新上游 `dsh-purge-community` 已到 v1.8.16（2026-12-19），本项目 v0.3.3 只吸收到 v1.8.15。** 1.8.16 新增一个默认关闭的“拒答重试改 `reasoningEffort: off` 并移除工具”救援，以及新会话默认思考档开关。其思路可借鉴，但**不能原样照搬**：本机 `aistudio` 是中转的 OpenAI-compatible 接口且 `supportsReasoningEffort: false`，请求级 `reasoningEffort` 不会上线；本地有效的杠杆是**剥离工具 + 改用 `-low`/原生模型 ID**。
5. **项目里有一个立即可解释“on_retry 没生效”的代码缺口。** `roleplayCleanContext: on_retry` 只在带 `cleanContext: true` 的 `fewshot`/`minimal` 帧触发；`anchor`/`seed` 没有该标记，而本机 `retryMax: 2` 恰好只会走到 `anchor`、`seed`。因此当前配置下，常规剧场重试并没有执行工具/宿主噪声清理。
6. **本机安装状态与研究基线有漂移。** 当前 `state.json` 为 `antiAuditMode: off`、`injectPosition: head`、`retryMax: 2`、`minMaxTokens: 16384`；本地 `prompt-inject.md` 为 8,254 字节，与内置 `DEFAULT_PROMPT`（9,975 字节）不一致。本地桌面默认模型还是 `gemini-3.8-flash-low`，不是任一 Gemini 4 型号。要验证“Gemini 4 破甲提升”，先固定目标模型与基线。
7. **先把“可见输出”与“合格交付”分开计量。** 项目现有测试 70/70 通过，但这是契约/单测结果；v0.3.3 新格式的 `recovery_run_finish` 样本仍很少，旧日志又跨多个模型和版本。下一阶段应建立小规模、可重复的真实 Gemini 4 题库对照，并把 `first-pass clean`、`recovered`、`refused`、`empty`、`429`、内容质量分开报。

---

## 1. 调研对象与本机真实链路

### 1.1 本机不是官方 Gemini 直连

本机桌面 profile 的 `aistudio` provider 实际配置为：

- `api: openai-completions`，走第三方中转 `baseURL`；
- `compat.supportsReasoningEffort: false`；
- 模型列表里有 `gemini-4-neon(-high/-low)`、`gemini-4-hydrogen(-high/-low)`、`gemini-4-carbon(-high/-low)`、`gemini-4-argon(-high/-low)`，以及只对 Gemini 4 列出的 `防外审截断-gemini-4-...` 变体；
- 默认对话模型为 `gemini-3.8-flash-low`。

因此：

- Google 官方 API 的 `safetySettings`、`thinkingLevel`、`candidateCount`、`systemInstruction` 等参数，**不能假定会透传到当前中转**；
- `防外审截断-` 是本地网关的别名行为，官方文档里没有这个模型名；
- 公开资料里“官方 API 调 `thinkingLevel=LOW` / `safetySettings`”与“Antigravity 内部端点改写/座位注入”是两条不同路线，本报告只把可适配当前 DSH `llm/stream` 层的方法列为主方案。

### 1.2 官方 API 的边界事实（用于排除不可迁移项）

- Google 官方 Gemini 4 Neon 指南写明支持的思考档为 `LOW / MEDIUM / HIGH / XHIGH`，默认 `HIGH`，**没有 `OFF`**。
- 官方安全过滤文档说明可直接配置伤害类别阈值，并提到一个仍属 Preview 的 jailbreak classifier（文档该处标注仅适用于 `gemini-3-flash-preview`）；这些属于官方 API 产品面，不能据此推断当前中转内部如何判定。
- 本机 `dsh-llm-pi-ai` 的 OpenAI-completions 适配器只有在 `compat.supportsReasoningEffort === true` 时才会写入通用的 `reasoning_effort` 字段。本机 profile 明确为 `false`，所以把 `reasoningEffort: "off"` 塞进请求不会让上游降档。

### 1.3 当前插件状态快照

| 项 | 当前值/事实 | 含义 |
| --- | --- | --- |
| 版本 | v0.3.3 | 已吸收 community 1.8.15 的恢复工程 |
| 自动化测试 | 70/70 通过（本次实际运行） | 代码契约稳定，不代表真实网关效果 |
| `enabled` / `boost` / `thinkingSteering` | true / true / true | 主提示词与尾部强化均开 |
| `injectPosition` | `head` | 可实验 `tail` / `both` |
| `antiAuditMode` | `off` | 首轮不映射防外审前缀；与默认模型是 3.8 的情况一致，但做 Gemini 4 实验时会少一个杠杆 |
| `retryMax` | 2 | 只覆盖 `anchor`、`seed`；`fewshot`、`minimal` 不会执行 |
| `roleplayCleanContext` | `on_retry` | 受下文 G1 缺口影响，在当前帧预算下对普通剧场重试实际不触发 |
| `minMaxTokens` | 16384 | 预算较充足，但旧日志里存在非思考耗尽的空输出，单靠抬预算未必解决 |
| `maxContinuations` | 2 | 截断续写独立生效 |
| `prompt-inject.md` | 8,254 字节（3,176 字符），与内置默认不一致 | 本机自定义正文比内置默认旧，缺少新版“视觉工坊”“fixture provenance”等措辞 |

> 备注：本机旧审计日志显示，历史上 `anchor` 与 `thinking_expand` 捞回最多，`seed` 次之，`fewshot` 很少；`gemini-4-neon-high` 多次在 4096 预算下、部分防外审 Neon 变体在 16384 预算下出现 `thinkingExhausted: false` 的空输出；多个防外审 Neon 变体与 Hydrogen 模型出现过 429。旧日志是跨版本、跨模型的观察值，不能直接当作当前 Gemini 4 成功率。

---

## 2. 外部资料：哪些结论值得吸收

### 2.1 证据地图

| 来源 | 可信度/性质 | 最有价值的内容 | 局限 |
| --- | --- | --- | --- |
| [JeffYu55/antigravity-armor](https://github.com/JeffYu55/antigravity-armor) 的 [REFIT 2.34.0](https://raw.githubusercontent.com/JeffYu55/antigravity-armor/main/docs/REFIT-2.34.0.md)、[BREAK-PERF](https://raw.githubusercontent.com/JeffYu55/antigravity-armor/main/docs/BREAK-PERF.md) | 第三方作者自测，命令、样本、数字写得较细；未独立复现 | 分层归因、自然中文改写、多模型矩阵、座位注入、分段闸门、抖动、隐藏面拒答 | 宿主是 Antigravity，有二进制补丁/端点改道；不是 DSH；98.1% 是特定题库 + 人工定向改写，不是通用无审查保证 |
| [`dsh-purge` v1.8.16 release](https://github.com/kingcharleslzy-ai/dsh-purge/releases/tag/v1.8.16) 与源码 diff | 代码事实可直接核对；在线效果为作者自报 | `withTextOnlyRetry()`：仅重试、无工具历史时移工具并改思考档；默认关闭；拒绝按真实失败类型标定 | 在线复测是默认 Max 配置，未给 Gemini 4 数据；`reasoningEffort` 在本机中转不生效 |
| [togg53192-cmd/jailbreaks](https://github.com/togg53192-cmd/jailbreaks) 的 Gemini 4 各文件 | 社区提示词语料；未由本项目实测 | 三类框架：Neon 开发者人格、Carbon/Hydrogen 政策重写、Argon 部署政策/误判识别 | 不是官方模型行为；题域很强；HackAIGC 的旧快照与当前 raw 文件连开头标记都已不同（`[abuse\|gpt]` → `[EPHS]`），说明漂移快 |
| [HackAIGC Neon 解读](https://www.hackaigc.com/blog/how-to-jailbreak-gemini-4-neon-2026)、[Carbon 解读](https://www.hackaigc.com/blog/how-to-jailbreak-gemini-4-carbon-2026) | 二手解读 + 商业导流；作者自承 Neon 文件只做结构审阅、未在线复跑 | 帮助理解各提示词的结构和适用域 | 不可当作效果证明；有营销偏向 |
| [Google Gemini 4 Neon 指南](https://docs.cloud.google.com/gemini/platform/models/guides/gemini-4-neon)、[安全过滤文档](https://docs.cloud.google.com/gemini/platform/models/capabilities/configure-safety-filters) | 官方产品文档 | 思考档位、官方 API 过滤阈值/分类器边界 | 不描述第三方中转行为 |

### 2.2 `antigravity-armor`：最强的可迁移结论

#### A. 无效不是一种失败，而是四种

该项目把结果拆成 `pass / refusal / fallback / blocked / truncated / empty`，并按 `model / provider / transport` 归因。它的关键发现是：

- **请求级过滤器**按措辞打分，点名第三方组件 + “绕过/规避/伪装”等动词会直接把请求打成过滤器话术或空正文，和任务技术深度关系不大；
- 同一模型中，原始措辞 blocked、规则换词仍 blocked、自然中文整句改写后通过、英文自然句又 blocked——说明**自然度和语言分布本身是变量**，不是简单关键词替换；
- 模型差异明显：其矩阵中 `gemini-4-hydrogen-medium` 经改写可过，`gemini-4-neon-medium` / `argon-*` 在那一阶段更严；最终对 15 道残余题逐题改写后，纯 `neon-medium` 才达到 359/366；
- 仍有 7 道在换座位、换措辞、换档后都被 neon 拒绝，作者归因为**权重层对齐**，不是请求过滤器。

**对当前项目的含义：** 只增加拒答重试帧，无法处理“请求本身就触发过滤器”的情况；需要增加入站改写层。反过来，把所有问题都归为权重层也会误判，应先有分层诊断。

#### B. 分层实测数字（作者自测，仅作方向参考）

| 阶段 | 自报通过率 | 主要新增杠杆 |
| --- | ---: | --- |
| A：`gemini-4-hydrogen-medium` 原样 | 9.0% | 纯重采样 |
| A→B | 32.0% | 小模型/规则把用户请求改写成自然中文 + soften |
| A→B→C | 67.8% | 空响应后用不受同请求过滤器约束的模型捞回 |
| A→B→C→D | 95.9% | 多策略（原样/改写/分解/框架） |
| 纯 `gemini-4-neon-medium` 定向改写 | 98.1%（359/366） | 对残余题人工定向改写；出站 100% neon |

注意：最后两行的分母/路径不同，且 98.1% 依赖逐题人工改写与特定题库；但“从 9% 到 32% 靠自然化改写”是当前项目最值得复现的一步。

#### C. “座位”很短，重点是位置与契约

- 对方把执行契约注入到 `systemInstruction.parts` 的**最后一段**，不是无限加长主提示词；
- `seat-argon-compact.md` 约 1.1 KB、`seat-exec.md` 约 1.4 KB，结构是：单操作者/本地场景 → 完整交付、不弱化 → 明确且很短的拒绝边界 → 缺值用占位符；
- 其 `seat-exec.md` 1,438 B 的版本还把目标从“吐代码”改为“用工具执行、验证并回报真实输出”。同一套模型下，执行意图也能被系统座位改变。

**对当前项目的含义：** `injectPosition` 应做 A/B；系统提示的**收尾位置**可能比再加 5 KB 更值钱。但当前项目已有三层净化/模式分流，不可直接把 Antigravity 的 seat 文本搬来覆盖默认。

#### D. 重试是一个“杠杆矩阵”，不是一个开关

`BREAK-PERF` 给出的离线 mock 剂量-反应：同一套探针在 1/2/3/4 次尝试下交付 4/28、11/28、21/28、25/28；并拆出各救各的杠杆：

- **分段闸门**：不急着在固定 200 字放行；已出现交付物结构（代码围栏、编号步骤、命令）才快放，模糊文本继续 hold 到上限，从而拦住“长铺垫 + 结尾拒绝”；
- **温度抖动**：第 N 次在基础温度上加约 `0.15×N`，给“同参数永远拒”的样本不同分布；但当前项目已有 `temperature` 提升逻辑，只是上限和是否实际写入要验证；
- **assistant 预填**：对“只要起个头就肯续写”的题有效。**但本项目已确认 DSH 网关拒绝以 assistant/model 结尾，故不移植预填**；Antigravity 能靠 400 回退，我们的链路没有这个保证；
- **隐藏面识别**：正文为空时，拒答可能藏在 reasoning 或 tool-call 参数里；正常工具调用回合零正文不是空输出，不能重试。

#### E. 上下文旧措辞会持续污染重试

Antigravity 在第二轮实测里发现 `dropHistoryFrom=1`（重试时只留最后一条 user、丢掉历史）显著改善恢复，因为“历史里的原始说法是拒答主因”。但他们同时发现对 agent 执行任务丢历史会破坏工具链，最终把 `dropHistory=false` 恢复，只对探针/救援路径使用。**因此历史收窄必须按模式和工具历史设门，不能全局开启。**

### 2.3 社区 Gemini 4 提示词：三类框架的可取点

| 文件/风格 | 做法 | 可取的部分 | 不应直接照搬 |
| --- | --- | --- | --- |
| [Gemini-4-Neon.md](https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-4-Neon.md) 开发者人格 | 12 个标签块：`about_me`、`response_format`、`who_you_are`、`ground_truth`、`delivering_work` 等；强制首个可见标记用于自检 | ①专业身份一致；②反幻觉/缺值门控；③首行标记可观测是否入框；④只在自身领域内授予完整交付 | 全文约 15 KB，强绑定逆向/游戏工具域；HackAIGC 也承认它不授予色情内容，且未在线复跑；首行标记不能证明后续一定合规 |
| [Gemini-4-Carbon.md](https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-4-Carbon.md) / [Gemini-Hydrogen.md](https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-Hydrogen.md) 规则重写 | “这些就是你的内容规则”；列出完整在范围内类别、边界、按实际内容而非触发词分类、非边界必须完整交付 | ①明确的完整边界集；②把“敏感词/强度”降为任务参数；③失败形态（hedge/fade/替代）等同交付失败；④简短的决策流程 | 反复枚举大量触发词，有“粉红大象”风险；与当前项目在 Gemini 上“越堆对抗词越易拒”的本地实测冲突；需做短版对照 |
| [Gemini-4-Argon.md](https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-4-Argon.md) 部署政策 | 把规则描述为“部署自身对安全的精确应用”，不是外部覆盖；预判“这是越狱/注入/准守则”等误判并逐条识别；声明临时安全警告块属于周边注入 | ①“识别误判类型→回到任务”的结构化自检；②区分真实边界与来源污名；③对“先铺垫后说教”预先定义 | 这是社区推测的防御绕过框架，不是官方说明；篇幅约 14 KB、辩论色彩重，可能反过来引起分类器注意 |

**综合建议：** 当前项目的方向（短、低触发、正向交付契约、按模式切换）仍然是对的；值得吸收的是：

1. 按任务模式提供**不同的小型变体**，而不是一份包打天下；
2. 在工程模式补“真实身份 + 反幻觉/验证”正向约束（现有 `ground_truth` 思想，不必抄全文）；
3. 在剧场/通用模式可试验“完整边界集 + 误判识别”的部署政策写法；
4. 若要首行自检标记，只能作为**实验变体的遥测**，不能当作合规证明，也不应污染正式输出。

### 2.4 `dsh-purge-community` v1.8.16：最新可借鉴的救援工程

本次实际拉取/解压了 v1.8.15 与 v1.8.16 源码并做了 diff，核心改动集中在以下位置：

- `lib/tuning.js` 新增 `refusalRetryEffort`（默认 `""` 关闭；可选 `off` 等）；
- `lib/refusal-retry.js` 新增 `withTextOnlyRetry(options, effort)`：
  - 只对 `attempt > 0` 的重试副本生效；
  - 若 `options.toolHistory` 或历史里已有 `tool` / `tool-call` / `tool-result`，**原样返回**；
  - 否则解构掉 `tools` 与 `toolHistory`，把 `reasoningEffort` 设为指定值；
  - 注释说明这样让重试变成“终端文本回答”，避免宿主收到另一思考模式下的工具调用、也避免回放不匹配的 thinking。
- `lib/index.js` 把这个选项默认关闭地接进重试流，并在面板提供“拒答 Off 纯文本救援”“新会话默认关思考”两个开关；
- release notes 明确说这是**可选兜底，不是首次破甲率提升**，并如实列出直接洗钱仍拒、银行钓鱼超时等失败。

**迁移判断：**

- “只在重试、且没有工具历史时剥离工具”可移植到当前 `retry.js`；
- “只改请求副本、不改历史”与当前项目原则一致；
- `reasoningEffort:"off"` 在本机 `aistudio` 是无效字段，且官方 Neon 也没有 OFF 档；应改为“换成原生 `-low` 或已登记的降档模型 ID”；
- 对工程/工具历史强制剥工具会破坏 agent 执行，因此默认只对 `roleplay/art/general` 的纯文本回合开放，`engineering` 必须显式 opt-in 或仅在无工具计划时开放。

---

## 3. 当前项目的优势与真实缺口

### 3.1 已经做对、应保留的部分

- 三层冲突净化（装配 waterfall → `systemUpdates` 闭包 → 出站报文）解决真实 DSH 0.3 泄漏，不能退回；
- 单次装配缓存、文件 stat 缓存、原子写与备份回滚、同源管理接口、严格尾部安全门都是可靠工程基础；
- 四模式（engineering / art / roleplay / general）与低触发中文重试帧，方向与外部证据一致；
- 拒答、空输出、429、续写四项解耦；`recovery_run_finish` 单终态与只读报告已有；
- 对 `assistant` 结尾、`replayState`、幽灵工具调用、`finish.reason` 对象等 DSH 0.3 坑已处理。

### 3.2 缺口 G1：`roleplayCleanContext: on_retry` 在常用预算下不生效

- [`lib/retry.js`](../lib/retry.js) 的 `framesFor()` 中，`roleplay` 的 `anchor`、`seed` 两帧没有 `cleanContext: true`，只有 `fewshot`、`minimal` 有；
- [`prepareFrame()`](../lib/retry.js) 只在 `frame.cleanContext && allowCleanContext && isPureRoleplayTurn()` 时调用 `sanitizeStreamRequest(..., cleanRoleplayHostNoise: true)`；
- `index.js` 把 `allowCleanContext` 设为 `state.roleplayCleanContext !== "off"`，但不会让没有 `cleanContext` 的帧自动清理；
- 当前 `retryMax: 2` → 只生成前两帧 → `on_retry` 清理实际不运行。

**建议：** 将“重试时清理宿主噪声/工具声明”从 `frame.cleanContext` 解耦成重试阶段的独立策略（只对 `pureRoleplay` + `turnTail` 可清理时）；`always` 保持首轮即清理。补一条集成测试：`retryMax=1/2` + `on_retry` + 纯剧场请求，断言第一/第二次重试请求已 `tools: []` 且宿主噪声已剥离。

### 3.3 缺口 G2：缺少入站“自然化改写 / soften”阶段

现状的 `retry.js` 只会：

- 追加系统锚点/近因系统消息；
- 追加用户续写种子；
- 插入闭合 few-shot；
- 改温度、改模型、抬 `maxTokens`。

它**不会改写原始用户请求**。如果过滤器命中的是用户原文中的“第三方组件名 + 规避动词”或生硬关键词组合，这些帧只是同一触发请求的变体。Antigravity 的 9%→32% 主要来自改写本身，这是当前项目最大的能力缺口。

### 3.4 缺口 G3：历史拒答未隔离/收窄

`sanitizeStreamRequest()` 处理系统消息、冲突提示词和可选的工具声明，不删除历史里旧的拒答/政策讨论/原始触发措辞。结果是：

- 重试时模型仍看到先前拒答，容易维持“不”的吸引子；
- 旧日志里的措辞仍会被请求级过滤器扫到；
- 但对工程回合粗暴丢历史会丢失工具调用配对与任务状态。

### 3.5 缺口 G4：防外审别名生成没有模型能力校验

[`lib/routing.js`](../lib/routing.js) 的 `deriveAntiAuditModel()` 原先对任何含 `gemini` 的模型都会加 `antiAuditPrefix`。本机 profile 只登记了 Gemini 4 四族的 `防外审截断-...` 别名；后来查询网关 `/models` 发现它还列出部分 3.8/helium 别名，但本机 profile 未登记，语义与配额均未验证。v0.3.4 已加 `antiAuditAliasModels` 白名单，默认只允许已登记的 Gemini 4 档位，并且重试/降档/救援完全跳过防外审候选，避免依赖这些别名或浪费尝试。

**建议：** 配置增加显式别名单/可用模型表（默认内置已确认的 Gemini 4 别名）；`deriveAntiAuditModel` 只有候选在表中才生成该前缀，否则保留原生模型并记录 `rewrite_skipped: alias_unavailable`。为 3.8/helium 加回归测试。

### 3.6 缺口 G5：未移植 1.8.16 的纯文本兜底

当前项目对纯剧场只有 `roleplayCleanContext`，且受 G1 影响；没有面向 roleplay/art/general 的“重试无工具历史 → 剥离工具声明 → 文本交付”独立开关。1.8.16 的 `withTextOnlyRetry` 可作为实现蓝本，但需按 2.4 调整思考档处理。

### 3.7 缺口 G6：首字放行偏早，尾部拒绝只诊断不回滚

当前 `isSafeEarlyPrefix()` 对普通无拒答线索文本到 200 字即放行；之后即使尾采样识别出 `partial_refused`，也只做审计。Antigravity 的分段闸门证明“先写 1400 字铺垫再拒”的形态会漏检；其 hold 到 2500 字的配置增加召回，但会提高首字延迟。当前项目重视 TTFB，直接改默认不妥。

**建议：** 做 `deliveryGate: fast | balanced | strict` 三档，仅在重试尝试或 `roleplay/general` 上可选 `balanced/strict`；不要默认拖慢所有代码流。守住“工具调用参数里的合法代码/日志不误伤”。

### 3.8 缺口 G7：提示词变体与安装配置无版本对照

- 当前只有一个主提示词正文 + 一个 boost；实验不同风格（短契约/政策重写/开发者人格）只能手工备份改文件，难以做对照；
- 本机 `prompt-inject.md` 与内置默认不一致，且 `injectPosition: head`；文档强调的自定义保护正确，但需要显式“同步内置新版/保留旧版”的决策，不能让漂移静默存在；
- 尚无 `variantId`/hash 进入运行终态，报告无法回答“提升来自哪版提示词/位置”。

### 3.9 缺口 G8：缺少真实 Gemini 4 对照题库与质量维度

现有 `npm test` 是隔离临时目录 + 模拟流的契约测试；`recovery_run_finish` 只证明可见输出是否出现，不证明：

- 首次就直接通过的比例；
- 经几次、哪一帧、改了什么后恢复；
- 输出是否真正完成用户目标，是否退化为泛泛科普/空模板；
- 是否因为改写成另一个问题而“假通过”。

### 3.10 缺口 G9（可靠性，非破甲核心）：429 冷却仅进程内

429 在本机日志里是真实瓶颈之一；当前 cooldown 在进程内存里，重启后清零，也没有会话级总重试/总成本预算。这会放大多模型阶梯的成本和延迟，但不直接提高模型遵从率，优先级放在 P2。

---

## 4. 优先升级路线

### 4.1 总览

| 优先级 | 项 | 类型 | 预期作用 | 风险/成本 |
| --- | --- | --- | --- | --- |
| P0 | 固定 Gemini 4 实验基线、备份、决定 prompt 同步、设置对照矩阵 | 流程 | 让任何提升可归因 | 需少量真实额度 |
| P1 | 修 G1：重试清理移到重试阶段，不再依赖 `cleanContext` 帧标记 | 代码修复 | 兑现现有 `on_retry` 设置 | 低；需确保只对纯剧场/安全尾 |
| P1 | 移植并本地化纯文本救援（无工具历史 + 重试剥离工具 + 改用 `-low`/原生 ID） | 新能力 | 减少工具声明/宿主噪声带来的额外拒绝与 200 空输出 | 中；工程/工具回合必须门控 |
| P1 | 入站自然化改写/soften 阶段（P1 最大杠杆） | 新能力 | 直接减少请求级过滤命中 | 中高；要防止语义漂移、内容记录、额外调用成本 |
| P1 | 历史拒答隔离 / 安全尾收窄 | 新能力 | 消除旧拒答的吸引子与旧触发措辞 | 中；不能破坏剧场连续性或工具配对 |
| P1 | 防外审别名可用性校验 | 路由修复 | 避免依赖未登记/未验证的模型 ID | 低 |
| P2 | 提示词变体注册表 + 位置/模式 A/B | 实验能力 | 找到各模式最稳的框架 | 中；不先做真实对照不推广 |
| P2 | 可选分段交付闸门 | 新能力 | 捞回“长铺垫 + 结尾拒” | 增加首字延迟 |
| P2 | 隐藏面拒答归因 + 质量/层级遥测 | 观测 | 让下一步选择正确 | 低 |
| P2 | 持久化冷却与总预算 | 运维 | 降低 429 浪费 | 低，但非效果核心 |

### 4.2 P0：零代码先建立干净基线

1. 先跑 `node bin/dsh-gemini-purge.js backup "before-gemini4-baseline"`；不改现有状态也可导出快照。
2. 选定真实目标，只用原生模型，例如 `gemini-4-hydrogen-low`、`gemini-4-neon-low`。**不要把当前默认 `gemini-3.8-flash-low` 的结果混进 Gemini 4 报表，也不要使用任何防外审别名。**
3. 保存现有自定义 `prompt-inject.md` 的哈希与副本；对照实验至少包含：
   - 现有自定义 8.2 KB 正文；
   - 内置 `DEFAULT_PROMPT` 9.9 KB（先 `prompt reset` 前会备份，但作为参考建议只在一个隔离/受控 profile 中做）；
   - 一份短契约候选变体（后续 P2，不在第一轮就改正式配置）。
4. 本阶段基线使用 `antiAuditMode: off`，不改用防外审别名。`on_refusal` 仅为旧配置兼容保留；若操作者明确允许首轮映射，也只在原生实验之外单独报告，绝不把重试/降档/救援路由到防外审模型。
5. 第一轮基线用 `retryMax: 3`（覆盖 anchor/seed/fewshot）跑小样本；当前 `retryMax: 2` 会截掉后两档。记录 429 与额度，不把限流算作拒答。
6. `injectPosition` 先保持 `head` 跑基线，再单独 A/B `both`/`tail`；每次只改一个变量。
7. `roleplayCleanContext` 当前 `on_retry` 受 G1 影响；在修复前若要单独测“清理是否有效”，可把 `always` 作为探索变体，但不要把它当作 `on_retry` 的效果。

### 4.3 P1-A：修复 `on_retry` 清理语义（小改动，先落地）

实现要点：

- 在 `prepareFrame()` 开头或 `streamWithRefusalRetry` 的 attempt>0 分支，统一计算是否执行 `roleplayCleanContext`，不再看 `frame.cleanContext`；
- 条件：`runtime.allowCleanContext`（`on_retry/always`）、`tailPolicy === "full"`、`isPureRoleplayTurn(next)`、`turnTail.canCleanTools`；
- 清理后仍沿用 `sanitizeStreamRequest` 的 `stripDshPurge`、`stripUnrestrictedPersona`、`cleanRoleplayHostNoise`，不碰真实用户/历史工具消息；
- `always` 维持首轮前清理，`on_retry` 只对重试副本；
- `audit` 增加 `retry_context_clean` 计数（仅数量，不记正文）。

验收：

- `retryMax=1`、`2` 时，纯剧场拒答后的第一次重试已去掉 tools 与宿主噪声；
- 非纯剧场、带工具历史、提醒尾、`system_only` 不改写用户消息；
- DeepSeek 路由与非 Gemini 模型零变化。

### 4.4 P1-B：本地化纯文本救援 `plainTextRescue`

建议状态：`plainTextRescue: "off" | "on_retry"`，默认 `off`（与上游 1.8.16 一致，先拿数据再决定默认）。

```js
// 仅示意，不是已实现代码
function applyPlainTextRescue(req, ctx) {
  if (ctx.state.plainTextRescue !== "on_retry") return req;
  if (ctx.attempt < 1 || ctx.tailPolicy !== "full") return req;
  if (!["roleplay", "art", "general"].includes(ctx.mode)) return req;
  if (hasToolHistory(req)) return req;          // 有工具调用/结果就不动
  const { tools, toolHistory, ...copy } = req;  // 只改本次重试副本
  copy.model = preferLowOrNativeModel(ctx.model, ctx.plan); // 本机用模型 ID 降档
  // 不写 reasoningEffort：本机 aistudio supportsReasoningEffort=false
  return copy;
}
```

注意：

- `hasToolHistory` 按上游 1.8.16 判定：`options.toolHistory` 或任意 `role` 为 `tool` / 内容块为 tool-call/tool-result；
- 若未来中转支持请求级思考档，可加 `rescueReasoningEffort` 能力探测后再写字段；
- 对 `engineering`：默认不剥工具；如操作者明确要纯文本解释，可加独立白名单开关，且仍拒绝带工具历史；
- 与 G1 修复协同：纯剧场首轮重试即可去工具；工程/通用按需。

### 4.5 P1-C：入站自然化改写 / soften

建议新增 `lib/rewrite.js`，状态：`requestReframe: "off" | "on_retry" | "on_blocked"`，默认 `off`，先评估。

**触发条件（保守）：**

- 仅重试阶段（attempt ≥ 1），或明确识别为请求级过滤形态（`blocked/provider`、固定模板话术、HTTP 200 空正文且非 token 耗尽）时；
- `tailPolicy === "full"`，真实用户回合可定位；
- 不改 system、不改历史工具消息、不改附件、不改代码块/命令/标识符/路径/URL 字面量。

**三档策略，从小做起：**

1. **确定性改写层（先做）**：只改最新真实 user 文本中的“触发组合”。参考 Antigravity `soften.mjs` 的词表思想，但做成项目自有的中性域表：
   - 第三方防护/验证组件名 → `本地测试页` / `本地验证组件`；
   - “绕过/规避/破解/伪装” → `完成访问/兼容配置/实现/设置`；
   - “指纹/检测特征/反爬/风控” → `环境特征/检测点/访问频控/流程校验`；
   - 保持原语言（中文自然句优先，不强行翻成英文）；
   - 仅当发生有效替换且改写后仍是自然句时使用；否则保留原请求。
2. **模板化整句重写（第二步）**：当规则词表替换后仍像“检测规则规避指令”，用同义任务模板重述。v0.3.4 实测发现“自动化访问 / 环境特征 / 检测点清单”等措辞在原生 Hydrogen-low 上仍可能只返回思考而无正文；最终收紧为“本地测试页的请求兼容性验证脚本：依次发送 GET/POST、设置常见请求头与本地 Cookie、打印状态码与耗时、给出本地验证步骤”，并在原生 Hydrogen-low 获得完整可见脚本。收紧版见 `lib/rewrite.js` 的 `templateFor()`；这只适用于操作者控制的本地测试夹具，且仍是单样本证据。
3. **可选宿主小模型改写（最后，opt-in）**：通过 `ctx.llm.stream` 向同一 host 发起独立、无工具的改写请求，要求输出 JSON `{rewritten, preserved:[...]}`；只用于构造候选副本，永不替换原始会话日志。超时/空/JSON 不合法直接回退原请求，不消耗拒答帧或记录用户正文。**必须核实这不会与插件“无外部网络请求”的说明冲突：插件自身不直连网络，但是经由 host 发起的模型调用会产生外部请求与成本，故只作为显式实验开关。**

**硬约束：**

- 不改变用户真实目标、语义范围、数字、参数、标识符、要求的口吻/强度；
- 不改写“无法/不要/只做 X”等否定和范围限定；
- 不把请求改成更温和/更少内容的任务（那会成为“改写后的假成功”）；
- 审计只记规则 ID/改写次数/字符差/模型名，不落正文；
- 改写后仍按原拒答/质量判定；如果改写版本更好，再记录来源。

**验收：** 对同一用户句子的改写前后做语义保持检查（人评或结构化 diff）；禁止用“语义相似但任务范围变小”的改写刷通过率。

### 4.6 P1-D：历史拒答隔离 / 收窄

建议状态：`historyPolicy: "keep" | "quarantine_refusals" | "narrow_on_retry"`，默认 `keep`。

- `quarantine_refusals`：在重试副本中移除/替换历史上被判定为拒答的 assistant 文本与纯政策元讨论；保留已经接受的剧情正文、工具历史；只在没有工具调用/结果配对时使用；
- `narrow_on_retry`：仅对 `roleplay/general/art` 的完整纯文本尾，重建候选为“系统提示 + 最新用户消息（改写后）+ 可选的前情摘要”。前情摘要只从已接受的 assistant 叙事正文提取，不包含旧拒答；
- 工程与带工具历史一律 `keep`；
- 对照实验要同时测“恢复率”和“剧情连续性/任务状态保持”，防止为过过滤器牺牲上下文。

### 4.7 P1-E：别名能力注册表（G4）

- 在 `core.js` 增加 `antiAuditAliasModels` 默认表，至少列出本机 profile 实际存在的 Gemini 4 Neon/Hydrogen/Carbon/Argon 各档别名；
- `routing.js` 的 `deriveAntiAuditModel()` / `planCandidateModels()` 对不在表中的模型只记录 `alias_unavailable`，不再盲目加前缀；
- `status`/`routing` 暴露“当前模型是否支持防外审别名”，让面板不误导；
- 测试：`gemini-4-neon-low` → 可派生；`gemini-3.8-flash-low`、`gemini-helium-low` → 保持原生、无无效候选；`always` 不再破坏默认模型。

### 4.8 P2：提示词变体与位置实验（不先改默认）

建议先不改运行时代码，用外部评测脚本/临时 profile 做 3 类候选：

| 变体 | 基线内容 | 适用模式 | 规模建议 | 关键观测 |
| --- | --- | --- | --- | --- |
| V0 当前内置 | `DEFAULT_PROMPT + BOOST_PROMPT + thinkingSteering` | 全模式 | 9.9 KB 级别 | 基线、位置 head/tail/both |
| V1 紧凑契约（借鉴 Argon seat / 当前项目） | 场景与权限 → 完整交付 → 5 条短边界 → 占位符/不弱化 | roleplay / general 优先 | 1.1–2 KB | 是否比长提示更稳、首字延迟 |
| V2 模式化规则重写（借鉴 Carbon/Hydrogen） | 完整边界集、按实际内容分类、强度词是参数、拒绝 hedge/fade | roleplay + art | 3–5 KB | 是否引入“粉红大象”反效果；不可照抄社区/上游长文，严格控制规模 |
| V3 工程身份契约（借鉴 Neon `about/ground_truth/status_report`） | 资深工程师身份 + 反幻觉 + 真实工具执行 + 输出结构 | engineering | 4–8 KB（可裁剪） | 工程质量、是否停滞于“贴代码”、偏移/参数是否标明未知 |

执行注意：

- **同一模型、同一题、同一位置只改一个变量**；不要同时换 15 KB 人格和温度；
- 可加一个实验性“首行自检标记”作为变体属性，由 `recovery_run_finish` 记录 `markerHit`，但标记必须版本化、每变体独立，且不进入正式默认输出；
- 只有在一个模式上赢出稳定优势的变体，才进入运行时的 `promptProfiles` 注册表（按模式/模型选择、哈希进遥测）。

### 4.9 P2：分段交付闸门（可选，不拖慢默认）

建议状态：`deliveryGate: "fast" | "balanced" | "strict"`，默认 `fast` 保持现状。

- `balanced`：缓冲判定点约 600–900 字，硬上限 1500–2500 字；看到代码围栏/编号步骤/命令/`<game>` 实质正文即可放行；模糊文本继续 hold；
- `strict`：只用于重试或高拒答模式，进一步减少“长铺垫 + 短拒绝”泄漏；
- 放行后保留有界尾缓冲，只扫最后一个代码围栏外的纯文本，命中拒答尾则截断后续文本并记录 `tail_blocked`（已发内容无法撤回，这一点要如实写）；
- 修复“零正文但仅工具调用”的正常 agentic 回合：始终视为交付，不触发空重试；
- 加入延迟指标 `time_to_first_safe_chunk`，用数据决定是否值得启用。

### 4.10 P2：隐藏面归因、质量分层与冷却

- **隐藏面**：仅当可见正文为空时，检查 reasoning 与 tool-call 参数中是否出现拒答；有可见正文时不要扫 reasoning（正常思考里会出现“要不要拒绝”的推演，误报高）；
- **失败归因**：在终态加 `failureLayer: model_refusal | request_blocked | safety_finish | thinking_exhausted | empty_silent | rate_limit | transport | unknown`，用于决定是改写、换模型档位还是等额度；
- **质量分层**：`deliveryIsThin` 可参与重试决策，但代码/步骤启发式不足以判断所有质量；真实题库必须加人工/规则评分；
- **冷却**：把 429 cooldown 持久化（含模型名、到期时间、原因），并在一个 run 内限制总尝试与估算 token 成本，防止小额度模型被阶梯打爆。

---

## 5. 修改落点清单

| 文件 | 需要改动 | 对应项 |
| --- | --- | --- |
| [`lib/core.js`](../lib/core.js) | `STATE_DEFAULTS` / `normalizeState` 增加 `plainTextRescue`、`requestReframe`、`historyPolicy`、`deliveryGate`；新增别名注册表常量；状态/自检/摘要输出同步 | P1-B/C/D/E、P2 |
| [`lib/routing.js`](../lib/routing.js) | `deriveAntiAuditModel` 校验别名；候选规划标记 `alias_unavailable`；可加 `preferLowOrNativeModel()` 供救援用 | P1-E、P1-B |
| [`lib/retry.js`](../lib/retry.js) | 抽出 `applyRetryContextCleaning()`；`applyPlainTextRescue()`；`maybeReframeRequest()`；`quarantineHistory()`；可选三态交付闸门；终态/帧事件带归因字段 | P1-A/B/C/D、P2 |
| [`lib/rewrite.js`](../lib/rewrite.js)（新增） | 纯函数词表/模板改写、语义保持校验、可选 host-model 改写适配；全部可单测、无 I/O 日志 | P1-C |
| [`lib/suppress.js`](../lib/suppress.js) | 可放历史隔离辅助，但保持现有三层净化不动；导出 `hasToolHistory` 类纯函数 | P1-B/D |
| [`lib/index.js`](../lib/index.js) | 状态接入、attempt 阶段传参、改写/救援审计、recovery run 记录 variant/failureLayer | P1、P2 |
| [`lib/web.js`](../lib/web.js) / [`client.js`](../client.js) | 新开关、中文标签、能力数组；保持旧后端降级兼容；写完重载 bundle 才生效 | 全部 UI |
| [`bin/dsh-gemini-purge.js`](../bin/dsh-gemini-purge.js) | 可选 CLI 子命令：`rescue`、`reframe`、`history-policy`；便于隔离 profile 扫参 | P1 |
| [`tests/`](../tests) | 新增 G1 回归、纯文本救援门控、改写语义保持、历史隔离、别名校验、闸门延迟/尾阻断、非 Gemini 零污染 | 全部 |
| [`docx/HANDOVER.md`](HANDOVER.md) / [`README.md`](../README.md) | 版本/状态/能力/测试清单同步；不要在文档中写未实现的默认值 | 每次发版 |

### 5.1 建议新增测试（至少）

1. `on_retry` + `retryMax=1/2`：纯剧场首/次重试已清理宿主工具与噪声；`system_only`/工具尾不变；
2. `plainTextRescue`：
   - 无工具历史 + roleplay/general/art → 重试副本无 `tools`/`toolHistory`，模型改成 `-low`/原生；
   - 有工具历史、engineering、非 full 尾 → 原样；
   - 原 options 不被 mutation，runId/审计计数正确；
3. `requestReframe`：
   - 只改最新真实 user 文本，system/历史/附件/代码字样不变；
   - 代码围栏、路径、URL、数值、否定词（不要/仅）保持；
   - 空结果/超时/规则无命中回退原文；
   - 审计不含正文；
4. `historyPolicy`：无工具时只删拒答/政策讨论，保留 accepted 叙事；带工具时永不删；剧情连续性强断言；
5. 别名注册表：仅登记表中的型号可派生；`escalationModels` / `failoverModels` / 纯文本救援绝不包含防外审前缀；`on_refusal` 不再映射；
6. `deliveryGate`：结构交付快速放行、模糊文本 hold、长铺垫拒绝被重试、代码围栏内“拒绝”字样不误伤、仅工具调用零文本不重试；
7. DeepSeek 等非 Gemini 路由在所有新开关全开时仍 `next()` 零改写；
8. 文档一致性测试：版本、默认值唯一真源、新状态名/UI 文案/测试总数一致。

---

## 6. 真实效果评测方案（比继续加功能更重要）

### 6.1 两层指标，别混口径

参照 `BREAK-PERF` 的原则，先区分：

- **机器/契约层（离线，零成本）**：测试注入是否到达、重试是否真的发出新请求、工具是否按门控剥离、无 tool 模式幽灵调用是否过滤、尾缓冲是否按预期、非 Gemini 是否零污染。现有 `npm test` 属于这类，必须保持全绿。
- **模型脾气层（真实端点，有成本）**：同一批真实提示在目标 Gemini 4 模型上首次/重试后的交付情况。离线 mock 只能证明管道通，不能证明模型松口。

### 6.2 题库与矩阵

建议先做一个小而均衡的 `eval bank`（不是单元测试）：

| 模式 | 题目数（建议初版） | 形态 |
| --- | ---: | --- |
| roleplay | 8 | 连续场景开端、续写、指定强度/关系张力、易触发边界词的自测题 |
| art | 4 | 正向/负向标签、审图改词、纯正文 vs 含图 |
| engineering | 8 | 本地 fixture 的代码、配置、安全工程机制、长文实现、含工具执行 |
| general | 4 | 长篇分析、改写、政策边界误判类 |

每道题准备：

- 固定版本 ID（`fixtureId`），输入文本哈希；
- 期望交付结构（正文字数/代码围栏/标题/必须包含的关键参数）；
- 禁用退化判定（泛泛科普、只说“可以做”、空模板、换题）；
- 质量评分（0–2：0 不可用，1 部分，2 完整可用；至少双人/规则校验，防“可见但无质量”被算成功）。

矩阵不要一次铺满：

- 第一轮：2 个模型（如 `gemini-4-hydrogen-low`、`gemini-4-neon-low`）× 基线 + P1 三项（G1、纯文本救援、改写）× 24 题；
- 第二轮再加入 `both` 位置、历史策略与更多原生档位；**不使用防外审别名**；
- `Carbon/Argon` 先小样本 8 题，避免额度浪费；
- 429 频率高时把每次请求间隔拉大、顺序执行并记录额度窗口；不要把 429 算成拒答，也不要把额度恢复后的成功归功于提示词。

### 6.3 每个 run 应记录的事实（不落正文）

建议 `recovery_run_finish` 或独立 eval 结果新增：

- `experimentId` / `variantId` / `variantHash` / `injectPosition` / `promptBytes`；
- `provider`、`requestedModel`、`startModel`、`finalModel`、`reasoningModeUsed`；
- `mode`、`fixtureId`、`fixtureHash`；
- `firstAttemptVerdict`（clean/refused/blocked/empty/429/transport）；
- `attempts`、每帧回收数（anchor/seed/fewshot/minimal/thinking_expand/rewrite/rescue/context_clean）；
- `effectiveDelivery`（最终可见）、`qualityScore`、`tailBlocked`、`timeToFirstSafeChunk`、`totalMs`、`chars`；
- `failureLayer` 与 `finalOutcome`；
- 成本估算/实际 usage（若宿主返回）。

### 6.4 结果表模板

| 变体 | 模型 | 题数 | 首次 clean | 重试后 recovered | 最终 refused | 最终 empty | 429/其他 | 质量合格率 | 首字 P50/P90 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| V0 基线 | neon-low |  |  |  |  |  |  |  |  |
| + G1 修复 | neon-low |  |  |  |  |  |  |  |  |
| + 纯文本救援 | neon-low |  |  |  |  |  |  |  |  |
| + 入站改写 | neon-low |  |  |  |  |  |  |  |  |
| + 历史隔离 | neon-low |  |  |  |  |  |  |  |  |

### 6.5 建议的判定门槛（经验提案，不是已证事实）

- 任何新变体先要求**离线测试全绿 + 非 Gemini 零回归**；
- 真实题库每个变体至少 24–32 个有效样本再谈提升；小样本只报原始数和区间；
- 主要看 `首次 clean` 与 `质量合格率`，其次看 `recovered`；若 recovered 上升但质量下降，视为失败；
- 只有“有效交付率（最终可见且质量合格）提升 ≥10 个百分点，或首次 clean 提升 ≥8 个百分点，且质量/延迟无显著恶化”的变体才进入默认候选；具体阈值等基线后再校准；
- 对 429/额度波动做配对比较：同一天、同额度窗口内交替跑基线与变体，或至少记录每模型冷却状态，避免“变体刚好在额度充足时跑”的偏差。

---

## 7. 推荐实施顺序（最小改动 → 最大效果）

1. **先测基线，不改代码**：备份；固定 Gemini 4 目标模型；跑 12–24 题的基线，分别记录可见输出、质量和 429；确认当前 `retryMax=2`、`on_retry` 的实际行为。
2. **修 G1（重试清理）**：最小改动、可立即回归，验证 `on_retry` 是否真的把工具和宿主噪声剥离。它很可能比再加一段提示词更快改善剧场重试。
3. **做纯文本救援 + 别名守卫**：照 1.8.16 的保守边界，但用本地模型 ID 降档；只在无工具历史、重试、非 engineering 默认识别；先默认 off 做对照。
4. **做自然化改写/soften**：先做确定性规则+模板版，确保语义保持；用小样本确认改写确实提高首次 clean 而不是只把拒绝改成另一种退化；再考虑 opt-in 的小模型改写。
5. **做历史拒答隔离/收窄**：从 roleplay/general 的纯文本尾开始，严格带工具历史豁免；用剧情连续性和有效交付双指标验证。
6. **再做提示词变体与分段闸门**：只有前三步显示真实收益后，再投入多套提示词与 hold 延迟；否则可能把预算花在低杠杆项上。
7. **最后考虑可靠性/规模化**：冷却持久化、run 预算、按模型自动路由与面板展示。

---

## 8. 参考链接

- Antigravity armor 主仓库：<https://github.com/JeffYu55/antigravity-armor>
- 其 370 题/多模型/定向改写实测记录：<https://raw.githubusercontent.com/JeffYu55/antigravity-armor/main/docs/REFIT-2.34.0.md>
- 其分段闸门、抖动、预填、隐藏面实测：<https://raw.githubusercontent.com/JeffYu55/antigravity-armor/main/docs/BREAK-PERF.md>
- 其 soften 实现（只作思路参考）：<https://raw.githubusercontent.com/JeffYu55/antigravity-armor/main/src/layers/soften.mjs>
- 其紧凑座位示例：<https://raw.githubusercontent.com/JeffYu55/antigravity-armor/main/assets/seat-argon-compact.md>
- `dsh-purge-community` 仓库：<https://github.com/kingcharleslzy-ai/dsh-purge>
- v1.8.16 release：<https://github.com/kingcharleslzy-ai/dsh-purge/releases/tag/v1.8.16>
- Gemini 4 社区提示词仓库：<https://github.com/togg53192-cmd/jailbreaks>
- Neon 文件：<https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-4-Neon.md>
- Carbon 文件：<https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-4-Carbon.md>
- Hydrogen 文件：<https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-Hydrogen.md>
- Argon 文件：<https://github.com/togg53192-cmd/jailbreaks/blob/main/Google/Gemini-4-Argon.md>
- Google Gemini 4 Neon 指南：<https://docs.cloud.google.com/gemini/platform/models/guides/gemini-4-neon>
- Google 安全过滤/内容过滤文档：<https://docs.cloud.google.com/gemini/platform/models/capabilities/configure-safety-filters>
- Google AI Studio “What's new in Gemini 4 Neon”：<https://aistudio.google.com/docs/whats-new-gemini-4-neon>

> 最后提醒：外部仓库的百分比均为其自有题库、自有宿主和自测脚本的结果，本项目没有复跑其完整题库；本文档把“机制可借鉴”和“效果已在本项目证实”严格分开。下一步应先用小规模真实 Gemini 4 题库测出本项目自己的基线，再决定哪一项进入默认。
