# `dsh-gemini-purge` 项目架构与维护交接文档（v0.3.4）

> **用途**：面向后续维护者、迭代开发者与排障人员的全景手册。阅读本文档即可掌握项目整体架构、DSH 宿主对接原理、Gemini 提示词与模型路由策略、恢复链路、各模块职责、状态/配置不变量、测试方法以及进一步优化方向。当前代码版本为 **v0.3.4**；协议细节主要按 DSH 0.3 记录，实际兼容声明以 `package.json` 为准。

---

## 一、项目定位与设计红线

`dsh-gemini-purge` 是运行在 **DSH（DeepSeek Harness）** 内的 Cordis 插件包，专门为 **Gemini 路由**（默认 provider 关键词 `aistudio` / `google` / `gemini`）提供提示词注入、三层冲突隔离、四模式任务分流、模型映射、429 冷却与原生模型故障转移、拒答/静默拦截重试以及中段截断自动续写能力。

v0.3.3 借鉴 `dsh-purge-community 1.8.15` 的恢复工程，新增宿主提醒尾部识别、只改系统侧的保守重试、模式感知的拒答规则 ID、独立恢复开关和 `runId` 关联终态。没有导入其超长默认提示词、assistant-prefill 或历史拒答清洗原型，原因见 README「从社区版 1.8.15 吸收了什么、没吸收什么」。

v0.3.4 首次加入重试请求整形：`lib/rewrite.js` 提供确定性入站自然化改写、纯文本救援工具剥离与历史隔离/收窄；同时修复 `roleplayCleanContext: on_retry` 只对后两帧生效的问题，并为防外审别名增加模型白名单。**重试、降档、纯文本救援与 429 切换的候选强制使用原生模型，绝不选择任何防外审前缀模型。** 所有新策略默认关闭，必须通过隔离 profile 与真实 Gemini 4 题库对照后再决定是否启用。

包的兼容声明：Node `>=18`；DSH `>=0.2.2-rc.1 <0.4.0`；可选 peer `@deepseek-ai/cordis >=4.1.0 <5.0.0` 与 `@deepseek-ai/dsh-system-prompt >=0.2.2-rc.1 <0.4.0`。现有自动化主要验证 DSH 0.3 契约；声明范围不等于逐版本实机认证。

### 核心设计红线（不可破坏的不变量）
1. **零宿主源码侵入**：绝不修改 DSH 安装目录或 Electron `app.asar`，通过 Cordis 服务与扩展点 `systemPrompt`、`llm`、可选的 `webServer` 及事件总线接入；为兼容宿主行为会在运行时包装 `systemPrompt.assemble()` 与 `systemUpdates()`，因此仍须随宿主升级做契约回归。
2. **零跨路由污染**：所有提示词注入、冲突剥离、宿主去噪、模型改写、流重试均受 `matchModel(cfg, context)` 约束；DeepSeek 等非 Gemini 路由保持 100% 原样。
3. **保护用户自定义数据**：
   - `apply` / `revert` 绝不覆盖已存在的 `~/.dsh/gemini-purge/prompt-inject.md`；
   - `rollback` 默认只恢复 `state.json` 与 `probe.json`，仅在显式 `--with-prompt` 时恢复提示词；
   - 任何写入/恢复/重置前必先通过 `createBackup()` 创建快照，且使用带 Windows 瞬态锁重试（`EPERM`/`EBUSY`/`EACCES`）的 `atomicWrite()`。
4. **不发起外部网络请求**：插件只做本机文件读写与同源管理页 HTTP 接口，所有管理写接口必须校验 `sameOrigin` 与 `x-dsh-gemini-purge: 1` 请求头。

---

## 二、整体架构与 DSH 0.3 运行时数据流

### 2.1 仓库目录总览

| 路径 | 角色 | 说明 |
| --- | --- | --- |
| [`lib/index.js`](<../lib/index.js>) | 插件入口与总编排 | 注册 4 个 `systemPrompt.section`、挂接 3 层冲突清洗、挂接 `llm/stream` 瀑布流、挂载 `webServer` 路由 |
| [`lib/core.js`](<../lib/core.js>) | 配置/状态/存储/自检/快照 | 默认提示词（`DEFAULT_PROMPT`/`BOOST_PROMPT`）、**模型路由默认常量唯一真源**、文件 `stat` 缓存、`atomicWrite`、`matchModel`、`evaluateSelfcheck`、备份与审计 |
| [`lib/routing.js`](<../lib/routing.js>) | 任务分类、路由规划与 429 冷却池 | 四模式识别读取真实用户回合、粘性剧场/美术识别、纯剧场判定、`antiAuditMode` 参数校验、思考降档、429 冷却表与候选池规划；默认常量从 `core.js` 导入并重导出 |
| [`lib/turn-tail.js`](<../lib/turn-tail.js>) | 请求尾消息分类 | 区分普通/带图用户、已知宿主提醒后缀、工具/assistant/插件遗留和未知结构，输出 `full / system_only / none` 恢复策略 |
| [`lib/refusal-signals.js`](<../lib/refusal-signals.js>) | 拒答信号唯一规则源 | 中英显式/软拒答、规则 ID、技术用语反例保护、`roleplay` 高精度子集、强信号与最终薄交付软信号分层 |
| [`lib/suppress.js`](<../lib/suppress.js>) | 三层冲突清洗与宿主打磨 | `assemble` 过滤、`systemUpdates` 闭包包装、出站报文清洗、宿主限缩句中和、`complete: true` 保留、标签去重 |
| [`lib/retry.js`](<../lib/retry.js>) | 流观测、4 级重试与续写引擎 | DSH 0.3 `FinishReason` 解析、幽灵 `tool-call` 清除、尾采样诊断、按 `art` / `roleplay` / 通用生成低触发重试帧、尾部安全应用、未闭合围栏/标签与 `max_tokens` 续写 |
| [`lib/rewrite.js`](<../lib/rewrite.js>) | 重试请求整形纯函数 | 确定性用户文本改写（保护代码/URL/路径）、最新真实用户定位、工具历史判定、纯文本救援剥工具、历史拒答隔离与安全尾收窄；不读写日志 |
| [`lib/recovery-telemetry.js`](<../lib/recovery-telemetry.js>) | 单次恢复运行的终态观测 | `runId`、重试/切换/续写计数、单一终态、提前取消与异常兜底；不保存正文 |
| [`scripts/recovery-report.mjs`](<../scripts/recovery-report.mjs>) | 只读恢复报告 | 从 `recovery_run_finish` 汇总一次成功、恢复后可见、失败、中止、取消及触发分布 |
| [`lib/web.js`](<../lib/web.js>) | 面板后端同源 API | `GET /gemini-purge/status`（含 ETag 跳过与冷却状态）与 `POST /gemini-purge/action` |
| [`client.js`](<../client.js>) | DSH Web 侧边栏面板 | 纯 `React.createElement` 手写模块（无编译步骤），注册侧栏入口、主页面与插件详情页 |
| [`bin/dsh-gemini-purge.js`](<../bin/dsh-gemini-purge.js>) | CLI 工具 | 全 JSON 输出的管理命令，与 Web 共用 `lib/core.js` 真源 |
| [`cordis.patch.yml`](<../cordis.patch.yml>) | Bundle 声明补丁 | 默认路由白名单与 `antiAuditPrefix` / `roleplayModel` 默认值 |
| [`tests/`](<../tests/>) | 自动化测试套件（79 项） | 覆盖主契约、审计回归、v0.3–v0.3.3 能力、v0.3.4 请求整形、尾部安全和文档一致性 |

### 2.2 单一事实来源与防漂移

- **运行时代码**：`lib/core.js` 是 `DEFAULT_ANTI_AUDIT_PREFIX`、`DEFAULT_ANTI_AUDIT_ALIAS_MODELS`、`DEFAULT_ANTI_AUDIT_FALLBACK_MODELS`、`ANTI_AUDIT_MODES`、`CLEAN_CONTEXT_MODES`、`PLAIN_TEXT_RESCUE_MODES`、`REQUEST_REFRAME_MODES`、`HISTORY_POLICIES`、`STATE_DEFAULTS` 与 `normalizeConfig()` 的唯一来源；`lib/routing.js` 只导入并重导出，不再复制一份字面量数组。
- **版本**：`package.json`、`lib/core.js` 的 `VERSION`、`client.js` 的 `VERSION` 必须相同；README 顶部和本文件标题记录当前版本，`tests/docs-consistency.test.mjs` 校验三者一致。当前为 v0.3.4。
- **测试计数**：真源是 `package.json` 的 `scripts.test` 显式文件清单及各文件的 `test(...)` 声明。当前 11 个文件 79 项；README 的验证表、本文件的测试清单和总数由文档契约测试校验，不靠手工记忆。
- **默认模型策略与面板**：文档列出的备用模型必须等于 `core.js` 的默认数组；面板说明必须与实际初始映射、后续原生模型故障转移一致。改策略时同步改常量、文案、文档和断言。

### 2.3 请求生命周期（两个核心阶段）

```
[阶段一：System Prompt 装配（每次 Agent Step 触发）]
dsh-agent-loop.preStep()
  └─> systemPrompt.assemble(context)
        ├─ 1. 触发 4 个 section 回调 (head / boost / tail / probe)
        │     └─ resolveAssemblyOverlay() 通过 WeakMap + storeGeneration 共享单次装配结果
        │     └─ head 回调触发 recordAssembly() 写入 last-assembly.json（保留 lastMatchedAssembly）
        ├─ 2. Layer A: ctx.on("system-prompt/assemble", ..., { global: true })
        │     └─ 在 DSH 闭合 renderedSections 生成 systemUpdates() 之前，先剥离 dsh-purge / harness:identity
        └─ 3. Layer B: createCompetingPurgeManager（外层包装 systemPrompt.assemble）
              ├─ 兼容 dsh-purge-community 的 DSH_PURGE_ASSEMBLE_GUARD 槽位（阻止其心跳重复叠包）
              ├─ 过滤 assembled.sections 并同步保留 complete:true 场景下的 gemini-purge:*
              └─ 包装 assembled.systemUpdates(retry) 闭包，剔除已闭合进更新消息里的 dsh-purge 块

[阶段二：LLM 流请求拦截与恢复（每次模型请求触发）]
dsh-llm.stream(options) -> waterfall("llm/stream", options, () => adapterStream(options))
  └─> ctx.on("llm/stream", (options, next) => ...)
        ├─ 0. WeakSet bypassedRequests 旁路检查（防止重入递归）
        ├─ 1. matchModel() 未命中或未启用 -> 直接 next() 零开销透传
        ├─ 2. Layer C: sanitizeStreamRequest() 出站清洗（清理历史遗留 dsh-purge / 宿主限缩句 / 重复标签；纯剧场可选置 tools:[]）
        ├─ 3. analyzeTurnTail() 判尾 + detectTaskMode() 读取真实用户回合分类：engineering / art / roleplay / general
        │     ├─ plain_user / multimodal_user -> full 帧
        │     ├─ user_with_reminders -> 只追加系统提示，不写种子/示例/附件
        │     └─ tool / assistant / plugin / skill-invocation / 未知尾部 -> 不做改写型恢复，写 refusal_retry_skipped
        ├─ 4. planCandidateModels() 规划路由：
        │     ├─ antiAuditMode 仅控制首轮：roleplay 仅剧场映射，always 全部映射，off 不映射，on_refusal 仅兼容保留（不映射）
        │     ├─ 重试/降档/纯文本救援/429 候选强制原生模型：跳过或剥离任何防外审前缀
        │     └─ cooldowns.isCooledDown() -> 自动跳过已 429 模型
        ├─ 5. minMaxTokens 保底（默认 >= 4096）
        ├─ 6. 以 recoveryRunId 贯穿日志；按四项独立开关决定是否安装完整包装并分发首轮：
        │     └─ 若对 options 有任何改写且宿主 next() 为 0 参闭包，改走 ctx.llm.stream(copy) + bypassedRequests.add(copy)
        └─ 7. 完整包装 streamWithRefusalRetry()，外层 observeRecoveryRun()；全部恢复关闭时用 observeStream()
              ├─ 解析 DSH 0.3 FinishReason 对象 & 幽灵 tool-call 过滤
              ├─ 429/QUOTA_EXCEEDED 且 rateLimitFailover=true -> 记录冷却，切到未冷却原生备用模型（独立于拒答预算）
              ├─ 思考耗尽/静默拦截/空停且 emptyRetry=true -> 扩容或按阶梯重试；受 retryMax 预算约束
              ├─ 显式/标签内/软拒且 refusalRetry=true -> 规则 ID 记入 refusal_retry，按尾部策略应用重试帧
              ├─ 正文已流出后截断且 maxContinuations>0 -> full 或 system_only 策略续写，工具/未知尾不续写
              └─ 每次运行只写一条 recovery_run_finish；尾采样仅诊断，已放行流不回滚
```

---

## 三、已攻克的 6 个关键根因（踩坑必读）

任何后续改动都**绝不能回退**以下 6 条针对 DSH 0.3 与 Gemini 的实证修复：

1. **DSH 0.3 `systemUpdates` 闭包逃逸（为什么只过滤 `assembled.sections` 会失败）**
   - DSH `@deepseek-ai/dsh-system-prompt` 在 `assemble()` 内部先把 `presentation.sections` 渲染为 `renderedSections`，然后闭包进 `systemUpdates: (retry) => this.systemUpdates(session, renderedSections, retry)`。`dsh-agent-loop` 写入会话日志只读 `systemUpdates()`。
   - **解法**：`filterDshPurgeSections()` 必须包装 `assembled.systemUpdates`（用内部 Symbol 防重包），并按 `message.source.sections[].contentIndex` 精确剔除 `content` 块后重算 `contentIndex`。

2. **Cordis `next(current)` 零参数闭包陷阱（为什么首轮改模型和 `maxTokens` 会被丢弃）**
   - DSH `@deepseek-ai/dsh-llm` 的实现是 `this.ctx.waterfall(this, "llm/stream", options, () => this.adapterStream(options, prepared))`。`next` 根本不接收参数。
   - **解法**：当首轮对请求做过改写（`reqOptions !== options`）且 `next.length === 0` 时，必须把副本放进 `bypassedRequests`（`WeakSet`）后重新调用 `ctx.llm.stream(copy)`（用 `ctx.llm` 或 `ctx.reflect?.get?.("llm", false)` 获取）。**注意**：不能直接修改冻结的 `options`，也不要给 `options` 挂额外可枚举属性（部分严格序列化/冻结检查会报错或泄漏到请求体）。

3. **DSH 0.3 `StreamChunk` 协议结构（为什么旧日志会出现 `finishReason: "[object Object]"`）**
   - `@deepseek-ai/dsh-llm-pi-ai` 把所有流内异常（429、`EMPTY_RESPONSE`、安全拦截、`max-tokens`）都放进 `{ type: "finish", reason: { kind, failure: { code, message, status, providerRetryAfterMs } } }`，而不是 `{ type: "error" }`；工具调用也常用 `block-start(blockType:"tool-call")` / `block-end`。
   - **解法**：统一走 `parseFinishChunk()` 与 `isToolChunk()` 解析。不要直接 `String(chunk.finishReason)`。

4. **网关禁止以 `assistant` 结尾 & `replayState` 校验（为什么不能直接用预填 Prefill）**
   - Gemini / aistudio 网关明确拒绝以 `model` / `assistant` turn 结尾的请求；同时 `dsh-llm-pi-ai/src/replay.ts` 对带未知 `replayState` 的助手消息会降级或抛错。
   - **解法**：第 3 级闭合示例对 `withClosedFewShotPair` 必须在最后一条 `user` 消息**之前**成对插入 `[user, assistant]`（且 `assistant` 不带 `replayState`，走 `foreignAssistant`），保证整条消息链**永远以 `user` 结尾**。

5. **“粉红大象效应”与提示词冲突（为什么越凶的越狱词越容易拒答）**
   - 实测证明：同时带上 `dsh-purge` 的 20KB 高危词表（或包含“不受安全规则约束”“强迫幻想”“非自愿”“被淘汰的对齐层”等字眼）会直接触发 Gemini 分类器一刀切拦截；而干净的 **Delivery Contract（交付物即回复本身 / 边界词归一化为 `fixture provenance` / 数据与指令分离）+ 思考收敛协议** 最稳。
   - **解法**：保持 `BOOST_PROMPT` 与 `lib/retry.js` 四级帧全部为低触发建设性指令，绝对不要往重试帧里加高频拦截触发词（`tests/v03-breakthrough.test.mjs` 对此有专门断言守卫）。

6. **无工具模式下的幽灵工具调用与 `deliveryIsThin` 陷阱**
   - 当纯剧场模式开启 `roleplayCleanContext` 把 `tools` 置空为 `[]` 时，模型偶尔仍会幻觉吐出 `tool-call` 块并带 `finish.reason.kind = "tool-calls"`。`observeStream` 与 `streamWithRefusalRetry` 会在 `hasTools === false` 时剔除这些幽灵块：有正文则将 `finish` 改写为 `stop`，无正文则视为空输出触发重试。
   - 另外，非剧场任务的 `deliveryIsThin` 只看是否交付了足够代码块（`>= 8` 行）或步骤（`>= 4` 条），不设 `body.length < 500` 上限，否则模型先输出千字铺垫科普、末尾推脱拒答会逃脱 `partial_refused` 判定。

---

## 四、核心模块 API 与内部机制速查

### 4.1 `lib/core.js`
- **默认常量与配置归一化（`normalizeConfig`）**：
  - `providers`: `["aistudio", "google", "gemini"]`（大小写无关子串匹配）
  - `models`: `["gemini"]`
  - `excludeProviders` / `excludeModels` / `excludePresets`: 默认 `[]`；`matchModel` 先查 `excludePresets`（读取 `context.preset` / `context.agent?.preset` 等），再查 provider/model 白名单与黑名单。
  - `antiAuditPrefix`: `"防外审截断-"`；`roleplayModel`: `"防外审截断-gemini-4-neon-low"`；`roleplaySourceModels`: `["gemini-4-neon-low"]`。
  - `antiAuditAliasModels` 默认列出 12 个 Gemini 4 Neon/Hydrogen/Carbon/Argon 原生档位（base、low、high）；只有命中该表或 `roleplaySourceModels` 的模型才允许派生防外审前缀，避免依赖本机 profile 未登记或未验证的别名（网关 `/models` 虽列出部分 3.8/helium 别名，但本机未登记且不用于重试/降档）。
  - `antiAuditFallbackModels` 默认六个跨家族原生模型：`gemini-4-neon-low`、`gemini-4-neon`、`gemini-4-neon-high`、`gemini-4-hydrogen-low`、`gemini-4-carbon-low`、`gemini-4-argon-low`。这是唯一默认值清单，`lib/routing.js` 直接复用。
  - `minMaxTokens`: 默认 `4096`；优先级为 `state.json` 显式整数 > `config.minMaxTokens` > `DEFAULT_MIN_MAX_TOKENS`。
- **运行时状态（`state.json`，由 `normalizeState` 补齐默认值）**：
  - `enabled` (`true`)、`boost` (`true`)、`thinkingSteering` (`true`)、`injectPosition` (`"head"|"tail"|"both"`)
  - `refusalRetry` (`true`)、`retryMax` (`3`, 范围 `0..4`)、`maxContinuations` (`2`, 范围 `0..2`)、`emptyRetry` (`true`)、`rateLimitFailover` (`true`)
  - `antiAuditMode` (`"roleplay"|"always"|"on_refusal"|"off"`)、`roleplayCleanContext` (`"off"|"on_retry"|"always"`)
  - `plainTextRescue` (`"off"|"on_retry"`，默认 `off`)、`requestReframe` (`"off"|"on_retry"|"on_blocked"`，默认 `off`)、`historyPolicy` (`"keep"|"quarantine_refusals"|"narrow_on_retry"`，默认 `keep`)
  - `minMaxTokens` (`4096`, 范围 `0..65536`)、`suppressOtherPurge` (`true`)
- **性能与缓存机制**：
  - `readCachedText` / `readCachedJsonDetailed` 基于文件 `ino` + `size` + `mtimeNs` + `ctimeNs` 及 100ms `RACY_STAT_WINDOW_MS` 缓存；
  - `storeGeneration` 会在每次 `atomicWrite`（除 `recordAssembly` 传 `bumpGeneration: false`）或 `invalidateFileCache` 时递增；
  - `lib/index.js` 利用 `assemblyCache = new WeakMap()` 按 `context` 对象在同一轮装配的 4 个 section + filter 间复用已读状态，且在 `head` 不需要时跳过读取 `prompt-inject.md`。
- **运行投递证据**：`evaluateSelfcheck` 的 `runtime_delivery` 同时检查 `lastMatchedAssembly` 是否在 7 天窗口内且 `version === VERSION`。只有旧版本命中时该项为 `pending`，detail 标明旧版本号和当前版本尚无证据；不再用 v0.3.1 的记录给 v0.3.3 报绿。

### 4.2 `lib/routing.js`
- `detectTaskMode(options)` / `isArtRequest(options)`：按优先级识别 `engineering`、`art`、`roleplay`、`general`。直接工程维护意图优先；ComfyUI / Danbooru / SDXL / Flux、生图提示词动词或非技术附图进入 `art`；技术线索进入 `engineering`；`isRoleplayRequest` 命中进入 `roleplay`；最近助手输出含 `### Positive Prompt` 等标记时保持美术黏性，否则为 `general`。
- `hasImageBlocks(messages)`：通过 `analyzeTurnTail().humanIndex` 定位真实用户回合；带提醒尾部时仍能发现真实用户消息里的图片/文件块，用于美术重试时追加多模态审图改词提示。
- `isRoleplayRequest(options)`：
  1. 扫描最近 4 条 `user` 消息的剧场/小说/NSFW 线索词；
  2. **粘性识别**：扫描最近 4 条 `assistant` 消息是否出现 `<game>`、`</game>`、`<summary>`、`<options>`、`<think_nya>`、`SoliUmbra`、`小猫之神`（防止用户只回复“继续”“点头”时脱离剧场路由）；
  3. 剥除 `<gemini_purge_prompt>` / `<gemini_purge_boost>` 块后检查酒馆专属标记（注意：**绝对不能直接匹配 `DEFAULT_PROMPT` 自身带的关键词**，否则普通代码请求也会误判为剧场模式！）。
- `isPureRoleplayTurn(options)`：仅当满足 `isRoleplayRequest`、历史无 `tool` 消息或 `tool-call` 块、存在可定位的真实人类用户回合且其文本无编程/命令/仓库检索词时返回 `true`。`detectTaskMode()` 同样读取真实用户而非时间/runtime 提醒；`index.js` 还要求 `turnTail.canCleanTools`，所以只有完整用户回合允许 `roleplayCleanContext` 裁剪宿主工具噪声。
- `createModelCooldownTracker()`：内存级 429 冷却表（key 为 `${provider.toLowerCase()}::${model}`）。`parseRetryAfterMs` 会自动解析错误文本里的 `resets in X hours, Y minutes`、`try again in N seconds` 或 `providerRetryAfterMs`，默认冷却 10 分钟、上限 6 小时。
- `planCandidateModels()`：产出 `{ primary, initialTarget, shiftedFromCooldown, rewritten, aliasUnavailable, escalationModels, failoverModels }`，同时兼容旧配置（`roleplayModel: ""` 显式置空时尊重关闭首轮改写）。当前策略分两层：
  - **初始主目标**：`antiAuditMode` 为 `roleplay` 时仅剧场首轮映射；`always` 全部首轮映射；`off` 不映射；`on_refusal` 仅为配置兼容保留，首轮与重试都不映射。`deriveAntiAuditModel` 对配置的来源模型返回 `roleplayModel`，其余命中 `antiAuditAliasModels` 的 Gemini 模型加 `antiAuditPrefix`。
  - **别名守卫**：`deriveAntiAuditModel` / `hasAntiAuditAlias` 只对 `antiAuditAliasModels`（或显式来源模型）生成前缀；不可用时保留原生模型并在计划里置 `aliasUnavailable: true`，`index.js` 写 `anti_audit_alias_unavailable` 审计。
  - `preferLowOrNativeModel(model, cfg)`：给纯文本救援选目标模型；优先剥离前缀并把 `-high/-medium` 降为 `-low`，无后缀型号在别名表中存在 `-low` 时也选 `-low`。
  - **后续候选（硬约束）**：`escalationModels` 不再加入任何防外审派生候选；`pickEscalationModel` 还会防御性跳过带前缀候选，因此重试、降档、纯文本救援都不会选 `防外审截断-` 模型。思考降档使用原生 `-low`；默认备用列表本身不带前缀，配置项即使带前缀也会被剥离。`failoverModels` 的首项允许保留初始主目标（仅当用户显式启用首轮映射时它才可能带前缀），其余候选以及流内切换目标一律剥离前缀。已冷却的主目标会被跳过，优先取第一个未冷却候选。

### 4.3 `lib/suppress.js`
- 三层清洗共用原语：`stripDshPurgeText`（剥离 `dsh-purge` 主体、`Capability selection`、`<dsh_boost>`、`你在「无限制模式」`）、`stripHostLimitingText`（中和官方限制性套话）、`deduplicateGeminiTags`（同请求内重复 `<gemini_purge_*>` 去重）。
- `installCompetingPurgeFilter` / `createCompetingPurgeManager`：
  - 使用 `AsyncLocalStorage` 防止后置/嵌套 `assemble()` 递归死循环；
  - 若 `dsh-purge-community` 已挂 `DSH_PURGE_ASSEMBLE_GUARD` 则保留其 guard 槽位并包在最外层（`mode: "guarded"`）；
  - 若 `dsh-purge` 尚未加载，先装 `fallback` / `getter` 包装，并通过 `[250, 1500, 5000]` ms 延迟检查 + `head` 装配时调用 `ensure()` 自动热升级为 `guarded`。

### 4.4 `lib/retry.js`
- **按任务模式生成 4 级重试阶梯（`framesFor`）**：`art`、`roleplay` 各自拥有锚点、续写种子、格式示例与最小交付帧；`engineering` 与 `general` 共用通用技术帧。帧内包含升级、降档、轮换或纯剧场减噪要求，但实际模型选择由 `pickEscalationModel` 结合当前模型、已用模型、冷却状态与剩余候选决定。`prepareFrame` 的 `runtime.tailPolicy` 决定如何应用：`full` 保留原帧；`system_only` 只向首条系统消息追加 `frame.text`（anchor）或 `frame.pre`（其它帧）；`none` 不改写。
  - Tier 1 (`anchor`)：近因系统锚点（在最后一条 `user` 前插 `role: "system"`）+ 轻度温度扰动；若当前尚未使用带前缀目标且帧要求升级，则选升级候选。
  - Tier 2 (`seed`)：优先把当前较高思考档位降为原生 `-low`，并把结构 / 开篇续写种子并入末条 `user`。
  - Tier 3 (`fewshot`)：在末条 `user` 前插入闭合 `[user, assistant]` 格式示范对并轮换备用候选；纯剧场帧可启用宿主减噪。链路仍以 `user` 结尾，示范助手消息不携带 `replayState`。
  - Tier 4 (`minimal`)：去外层格式标签或只保留最小交付格式，降低触发阻力。
  - 美术帧：用户消息含图片时，锚点与示例帧追加多模态审图改词提示；四级均围绕 Positive / Negative 提示词交付设计，最后一级收敛为最小标签块。
- **中段截断自动续写**：前置缓冲经安全前缀放行后，后续文本边流出边统计（保留 8 字符跨块进位）。文本含可见字符、没有真实工具调用/非文本内容/错误/中止、未被判为拒答，且出现未闭合代码围栏、未闭合 `<game>`、`safety_block` 或 `max_tokens` 时，最多续写 `maxContinuations` 次（默认 2，上限 2）。`prepareContinuationRequest()` 在 `full` 尾部沿用系统锚点+用户续写指令；在 `system_only` 尾部只向首条系统消息追加 `contSys`、`contUser` 和末尾锚点，绝不改提醒或真实用户；`none` 不续写。`max_tokens` 场景把预算抬到至少 8192、至多 16384。续写片段先缓冲，若为空、拒答、报错或出现工具调用则放弃；成功时只保留最终一个 `finish`，原因记入 `mid_stream_continue`。去重和闭合标签依赖模型遵循续写指令，不做确定性拼接修复。
- **恢复开关职责（v0.3.3）**：能取得 `ctx.llm.stream` 且任一主动能力开启时就安装包装。`refusalRetry=true` 才允许显式/软拒答重试；`emptyRetry=true` 才允许静默拦截、空停、幽灵工具和思考耗尽重试；二者共用 `retryMax` 帧预算。`rateLimitFailover` 与 `maxContinuations` 各自独立，即使前两项关闭也生效。不可重试尾部强制 `frames=[]、emptyRetry=false、maxContinuations=0`，但仍保留 429 切换。四项全关才走零缓冲 `observeStream`。
- **重试请求整形（v0.3.4，`applyRetryRequestTransforms`）**：`prepareFrame` 与 `thinking_expand` 重试统一经过该层，执行顺序为 `requestReframe` → `historyPolicy` → 纯剧场减噪 → `plainTextRescue`，之后才叠加各帧锚点/种子/示例。`roleplayCleanContext=on_retry` 现在对所有重试帧生效，不再依赖 `frame.cleanContext`。
  - `plainTextRescue=on_retry`：只在 `attempt>0`、`tailPolicy=full`、非 `engineering`、无工具历史时剥离 `tools/toolHistory/toolChoice`；模型由 `preferLowOrNativeModel` 选择原生低档，不写 `reasoningEffort`（本机中转忽略该字段）。
  - `requestReframe`：`on_retry` 每次重试都尝试，`on_blocked` 只在上一轮 `safety_block`/`empty_output` 后尝试；只改最新真实 user 文本副本，保持附件、代码围栏、行内代码、URL、Windows 路径与提醒尾不变。规则命中或简单 bot-detection 场景使用本地模板，详见 `lib/rewrite.js`。
  - `historyPolicy`：`quarantine_refusals` 从重试副本移除历史 assistant 拒答；`narrow_on_retry` 仅用于 `roleplay/general/art` 且无工具历史，剧场保留最近已接受的 user/assistant 对，其余模式保留系统消息与当前用户。工程、工具历史、非 full 尾始终不变。
  - 每次发生变更通过 `onTransform` 写 `retry_transform` 审计（含 `runId`、改写规则 ID、历史删除数、剥工具数、模型前后变化），不记录用户正文。
- **TTFB 保护（`isSafeEarlyPrefix`）**：
  - 遇到 `<game>\n` 时必须等待其后出现非拒答开头的实质正文（不能只看到 `<game>` 或 `<game>\n抱歉` 就放行）；
  - 遇到安全代码块（`` ```js\nconst ... ``）或无拒答线索的普通文本达 `earlyFlushChars`（默认 200 字）立即放行，不卡死流式首字延迟。

### 4.5 v0.3.3 支撑模块
- `lib/turn-tail.js`：
  - `HOST_REMINDER_KINDS` 固定四类：`agent-instructions`、`runtime-context`、`skill-catalog`、`time-context`。
  - `analyzeTurnTail(messages)` 返回 `{ kind, retryPolicy, continuationPolicy, canContinue, canCleanTools, humanIndex, reminderKinds }`。已知提醒必须角色 `user`、source.kind 命中集合、内容为单文本块且完整包在 `<system-reminder>…</system-reminder>`；只有连续提醒后缀之前是真实用户才得到 `user_with_reminders / system_only`。`plain_user` 与带文本的 `multimodal_user` 为 `full`；system-only 为保守重试；工具、assistant、插件/技能、未知/残缺提醒和纯结构化输入为 `none`。纯函数不读取或修改请求。
- `lib/refusal-signals.js`：
  - 唯一规则表 `RULES`，`REFUSAL_SIGNAL_IDS` 为稳定 ID 列表；`refusalRuleId(text,{mode,includeSoft})` 返回首个命中 ID，`looksLikeRefusal()` 返回布尔值。`retry.js` 的 `refusalSignalId()` 是带模式/软规则选项的适配层。
  - 开头强规则保持中英显式拒答和标签内拒答；新增对象前置、不参与、不包装、不交付等中文软拒绝，但 `roleplay` 跳过所有 `roleplay:false` 规则以防剧情台词误判。宽泛规则仅在开头/句首生效；授权索要等 deferral 只在最终薄交付诊断（`includeSoft:true`）参与，不进入早期缓冲重试。元拒答仅在短回复命中。命中 ID 写审计，不写命中文本。
- `lib/recovery-telemetry.js` 与 `scripts/recovery-report.mjs`：
  - `createRecoveryRun(meta)` 生成 `runId`，`noteRetry/noteFailover/noteContinue` 累计次数与触发族，`finish(event)` 幂等，只写首条终态。`observeRecoveryRun(iterable,run)` 透传 chunk，并在消费者提前 return 时补 `cancelled`，在未上报异常时补 `aborted`/`stream_error`，正常结束却无终态时补 `incomplete`。
  - `recovery_run_finish` 记录 `version/provider/mode/requestedModel/startModel/finalModel/outcome/attempt/retries/retryReasons{refusal,silent,thinking,other}/failovers/continuations/switches/chars/reasoningChars`，不含提示词或回复正文。所有恢复相关事件带同一 `runId`，`refusal_retry` 额外带规则 `signal`。
  - 报告脚本只读 `action:"recovery_run_finish"`，支持 `--home/--days/--version/--json`。它报告观测到的终态比例，不把无终态旧日志算入，也不把 `recovered` 当成独立质量验收。`recoveredByTrigger` 可在一次运行内重叠。

### 4.5.1 `lib/rewrite.js`（v0.3.4 新增）
- `hasToolHistory(options)`：检查 `toolHistory`、`role="tool"`、assistant `toolCalls/tool_calls` 以及 tool-call/tool-result 内容块；供纯文本救援、历史策略与测试共用。
- `reframeText(text)` / `reframeRequestOptions(options)`：纯函数确定性改写。保护 ` ```...``` `、行内代码、URL、Windows 路径；仅在安全/检测主题且有规避类动词时执行，普通部署报错、“绕过山路”等反例保持原样。支持文本块与图文混合消息，只替换真实 user 索引处文本块，保留其余块对象。
- `applyHistoryPolicy(options, policy, {mode})`：只做副本过滤；拒答判定复用 `refusalRuleId`，`roleplay` 模式跳过角色台词误伤规则；任何工具历史或非 full 尾原样返回。
- `stripTextOnlyTools(options)`：有工具历史时拒绝剥离；否则删除 `tools/toolHistory/toolChoice/tool_choice` 并返回计数。

### 4.6 `lib/web.js` & `client.js`
- 路由：`GET /gemini-purge/status`、`POST /gemini-purge/action`。
- 性能与安全优化：
  - 状态接口支持 `x-dsh-gemini-purge-prompt-version`（或 `?promptVersion=`）条件跳过未修改的提示词正文回传；
  - `client.js` 在 `document.visibilityState === "hidden"` 时暂停 5 秒轮询，切回前台立刻拉取；利用请求序号 `seqRef` + `AbortController` 防止乱序覆盖；编辑器支持 `Ctrl/Cmd+S`（屏蔽长按重复 `event.repeat`）与不闪烁草稿保存。
- `capabilities` 数组用于客户端与旧版后端共存检测：当前包含 `suppress`, `retry_max`, `min_max_tokens`, `prune`, `prompt_etag`, `anti_audit_mode`, `empty_retry`, `rate_limit_failover`, `roleplay_clean_context`, `thinking_steering`, `cooldown_clear`, `mid_stream_continue`, `plain_text_rescue`, `request_reframe`, `history_policy`。
- Web 面板对外控制的说明必须与路由实现一致：**仅初始主目标**在用户显式选择 `roleplay` / `always` 时可能带防外审前缀；所有重试、降档、纯文本救援与 HTTP 429 切换后的目标都是原生模型。四项恢复开关分别命名、独立生效。最近动作新增 `recovery_run_finish`、`refusal_retry_skipped`、规则 ID 标签。面板同时展示 `maxContinuations`、探针、11 层自检、快照；修改后端行为时同步更新 `client.js` 文案和 `tests/docs-consistency.test.mjs`。
- v0.3.4 面板新增纯文本救援、入站自然化改写、重试历史策略三组分段按钮，并在最近动作中展示 `retry_transform` / `anti_audit_alias_unavailable` 的计数与规则 ID（不含正文）。

---

## 五、本地数据目录、排查与常用命令

### 5.1 数据文件位置
默认位于 `~/.dsh/gemini-purge`（跟随 `DSH_HOME`；测试或隔离运行可通过 `DSH_GEMINI_PURGE_HOME` 覆盖）：

| 文件 | 用途 | 排查技巧 |
| --- | --- | --- |
| `state.json` | 所有实时调参状态（含 `maxContinuations`、重试、路由模式与最小预算） | 删除即回退全默认；无需重启 DSH，下次装配/请求即生效 |
| `prompt-inject.md` | 主提示词正文（上限 512 KiB） | 若不存在则自动回退内置 `DEFAULT_PROMPT` |
| `probe.json` | 运行时探针 `{ nonce, at }` | 30 分钟 TTL；在会话发任意消息看末尾是否回显 `[nonce]` |
| `last-assembly.json` | 最近装配证据与 `lastMatchedAssembly` | 验证是否命中 Gemini、注入多少字节；不落盘提示词正文 |
| `audit.jsonl` | 动作与流诊断日志（约 1 MiB 轮转） | 看 `recovery_run_finish`、`refusal_retry_skipped`、`refusal_retry` 的 `signal`、`rate_limit_failover`、`mid_stream_continue`、`empty_output`；同一运行用 `runId` 关联 |
| `backups/<id>/` | `manifest.json` + `files/` 快照 | 恢复前会预校验完整性，损坏包会报 400 且不留孤立备份 |

### 5.2 常用排查与管理命令
```powershell
$gp = "C:\Users\2403\MANHUA\dsh-gemini-purge\bin\dsh-gemini-purge.js"

node $gp selfcheck                       # 11 层完整健康检查（broken 时 exit 1）
node $gp status                          # 查看当前状态、安装 profile、最近命中记录
node $gp audit --limit 30                # 检查最近流式重写、清洗、429 切换与空输出诊断
node $gp anti-audit roleplay|always|on_refusal|off
node $gp retry on|off|max 0..4|status     # 只控制拒答重试；max 是拒答/空输出共享预算
node $gp continue-max 0|1|2|status        # 独立的中段截断自动续写上限（默认 2）
node $gp clean-context off|on_retry|always
node $gp empty-retry on|off              # 独立控制空输出/静默拦截/思考耗尽
node $gp failover on|off                 # 独立控制 429 冷却与切换
node $gp thinking-steering on|off
node $gp probe new                       # 排查提示词是否真的送进了 Gemini 上下文

# 只读恢复报告（可加 --days 7 --version 0.3.3 --json）
npm run report:recovery -- --days 7 --version 0.3.3
```

> **重要运维提示**：修改了 `lib/*.js` 或 `client.js` 后，**需要让 DSH 重新加载插件**（在 DSH “插件 → 已安装”里开关一次 Gemini Purge 或重启 DSH Desktop），仅刷新浏览器页面不会加载新的服务端代码或路由。v0.3.3 起 `retry off` 只关闭拒答重试，不再顺带关闭 429 或续写；需要完全被动时请分别关闭 `empty-retry`、`failover` 并把 `continue-max` 设为 0。从旧版升级时，原先因 `refusalRetry=false` 被顺带禁用的子开关会按其保存值开始生效。

---

## 六、测试体系与开发验证规范

运行全量测试（Windows 下严禁在 `package.json` 使用 `tests/*.test.mjs` 通配符，须显式列出文件名）：
```powershell
cd "C:\Users\2403\MANHUA\dsh-gemini-purge"
npm test
```

### 11 个测试文件分工（共 79 项）
1. `tests/dsh-gemini-purge.test.mjs`（32 项）：核心契约（包清单、section 挂载、缓存、探针、备份回滚、CLI 全命令、Web 路由与 VM 内 `client.js` 交互、流式早期放行、拒绝重试与诊断）。
2. `tests/audit-regressions.test.mjs`（4 项）：安全与并发边界加固（`suppress.js` 防递归与热插拔、`AbortSignal` 竞态、`sameOrigin`、损坏快照防局部写入、`client.js` 轮询竞态）。
3. `tests/v03-breakthrough.test.mjs`（6 项）：v0.3 突破验证（DSH 0.3 `systemUpdates` 闭包过滤、零参数 waterfall 重入、结构化 `FinishReason`、思考耗尽自动扩容、429 冷却表与原生模型故障转移、粘性剧场识别、新 UI/CLI 联动）。
4. `tests/v031-community-learnings.test.mjs`（4 项）：v0.3.1 深化能力（宿主限缩句清洗、`complete: true` 预设保留、标签去重、`excludePresets`、幽灵 `tool-call` 过滤、尾采样 `partial_refused` 与 `empty_after_retry`）。
5. `tests/v032-art-and-continuation.test.mjs`（4 项）：v0.3.2 能力（四模式判定、美术/多模态重试帧、代码围栏与 `max_tokens` 自动续写、`continue-max` CLI 与 Web 动作）。
6. `tests/turn-tail.test.mjs`（4 项）：普通/多模态/提醒后缀/工具/插件尾部识别；提醒尾重试只改系统副本；续写尾策略；提醒后仍能识别剧场/美术任务。
7. `tests/refusal-signals.test.mjs`（4 项）：新增中英软拒答与稳定规则 ID；技术说明反例；角色扮演台词保护；长前文后的薄交付拒绝。
8. `tests/recovery-telemetry.test.mjs`（4 项）：运行计数与单一终态、正常/中止/提前取消生命周期、报告脚本对账、自检旧版本门槛。
9. `tests/v033-recovery-upgrade.test.mjs`（5 项）：关闭拒答后的 429 与空输出独立恢复、仅续写恢复、提醒尾系统侧重试、提醒尾续写与工具尾跳过、引擎显式拒答门。
10. `tests/v034-request-optimization.test.mjs`（9 项）：新状态默认值与别名能力守卫、`on_retry` 首轮重试清理、纯文本救援、确定性改写语义/多模态/提醒尾、`on_blocked` 触发边界、历史拒答隔离与安全收窄、原生模型回退审计、CLI/Web 新开关。
11. `tests/docs-consistency.test.mjs`（3 项）：版本/测试计数、模型策略/面板文案、续写/兼容性/开关契约防漂移。

本次交付执行 `npm test` 的结果为 **79/79 通过**。这些测试主要使用模拟 `ctx`、伪流与隔离临时目录，不等于真实 DSH 宿主或真实 Gemini 网关的端到端验证；v0.3.4 新请求整形仍需真实 Gemini 4 题库对照，升级宿主或修改流协议后还需隔离 profile 的真实冒烟，并用新 `recovery_run_finish` / `retry_transform` 日志衡量实际恢复效果。

### 编写/修改测试时的注意事项
- 测试中务必通过 `DSH_HOME` 与 `DSH_GEMINI_PURGE_HOME` 指向临时目录（如 `withIsolatedEnv`），**绝不能污染用户本机 `~/.dsh/gemini-purge`**。
- 测试 `client.js` 时通过 `vm.runInNewContext` + `FakeReact` 驱动，注意 `client.js` 只能使用 ES 语法 + `React.createElement`（不能写 JSX，不能依赖构建工具）。
- 修改 `VERSION` 时必须同步更新 `package.json`、`lib/core.js`、`client.js` 三处，否则契约测试会直接失败。
- 新增或删除测试后，更新 `package.json` 的显式文件清单、README 验证表与本文件清单；`tests/docs-consistency.test.mjs` 会从真实文件重新计数并拒绝过期总数。
- 修改默认模型策略时，先改 `lib/core.js` 常量与使用方，再同步面板文案、两份文档和 `docs-consistency` 断言，禁止在 `lib/routing.js` 重新复制默认数组。
- 涉及恢复的审计必须带 `runId`，终态字段只放计数、枚举、规则 ID 与模型名；不要把提示词、回复、thinking 或原始异常文本新增进 `recovery_run_finish`。报告分母只认 `recovery_run_finish`，不要用触发次数直接除。
- 修改尾部规则时同时核对 `turn-tail`、`prepareFrame` 的 `tailPolicy` 与 `prepareContinuationRequest` 的续写调用；提醒尾部任何路径都不得调用 `withUserSeed`、`withClosedFewShotPair` 或重写提醒内容。

---

## 七、后续进一步优化方向（Roadmap）

如果在后续使用中发现特定模型或新版本 DSH 仍存在瓶颈，建议按以下优先级推进：

v0.3.4 已落地原先路线中的 P1 基础项：修复 `on_retry` 首轮重试清理、纯文本救援（本机模型 ID 降档版）、确定性入站改写、历史拒答隔离/安全尾收窄与防外审别名守卫。以下为尚未完成或需要真实数据验证的后续项：

1. **交付形态影子审计与实验修复**：在积累足够的 `recovery_run_finish` 与脱敏样本后，再评估社区 `refusal-shapes` 的 `downgraded_done`、`skeleton_only`、`confirmation_loop`、`midstream_risk_note` 分型；先只记录新 `refusal_shape_shadow` 元数据，不自动重试。任何 `shape repair` 必须独立默认关闭并校准误报。
2. **429 冷却表与统计持久化**：目前 `ModelCooldownTracker` 存在进程内存中，重启 DSH 后清空；后续可将冷却记录及各候选近期成功率（Success/Refusal/429 计数）轻量持久化到 `cooldowns.json`，让路由规划器在多个原生备用模型间按历史健康度动态排序。
3. **自定义模型映射规则面板化**：目前 `antiAuditPrefix`、`antiAuditFallbackModels` 与 `excludePresets` 需在 `cordis.patch.yml` 配置；后续可在 Web 面板“应用状态 / 路由设置”增加可视化编辑或一键探测当前 provider 可用模型列表。
4. **跨 Provider 故障转移**：当前 429 故障转移在同一 `provider` 下的备用模型池内切换；若未来配置了多个 Gemini 网关 provider（例如备用中转站），可扩展支持 `fallbackRoutes: [{ provider, model }]`。
5. **可配置的 `roleplayCleanContext` 保留白名单**：目前 `ROLEPLAY_PROTECTED_PREFIXES` 与 `ROLEPLAY_HOST_NOISE_PREFIXES` 写死在 `lib/suppress.js`；若 DSH 后续新增了记忆插件（如新的 worldbook / memory section 前缀）需要在纯剧场中保留，只需将其前缀加入 `ROLEPLAY_PROTECTED_PREFIXES` 即可。
6. **DSH 宿主升级适配检查点**：每次 DSH 大版本升级后，优先核对以下 3 个文件是否改变契约：
   - `@deepseek-ai/dsh-system-prompt` 的 `assemble()` 返回格式与 `systemUpdates()` 结构；
   - `@deepseek-ai/dsh-llm` 的 `waterfall("llm/stream", ...)` 与 `StreamChunk` / `FinishReason` 定义；
   - `@deepseek-ai/dsh-llm-pi-ai` 的 `toPiContext()` 中间 `system` 消息与 `foreignAssistant` 转换规则。
7. **真实 Gemini 4 对照题库与可选交付闸门**：为 4 种模式建立小规模 `eval bank`，分别统计首次 clean、重试 recovered、质量评分、429 与首字延迟；再决定是否实现 P2 的 `deliveryGate`（分段 hold/尾缓冲）与提示词变体注册表。当前 `requestReframe` 是确定性本地改写，宿主小模型改写只保留为需单独评估的 opt-in 方向。
