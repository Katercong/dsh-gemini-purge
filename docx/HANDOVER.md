# `dsh-gemini-purge` 项目架构与维护交接文档（v0.3.1）

> **用途**：面向后续维护者、迭代开发者与排障人员的全景手册。阅读本文档即可掌握项目整体架构、DSH 0.3 宿主对接原理、Gemini 破甲策略设计依据、各模块职责、状态/配置不变量、测试方法以及进一步优化方向，无需逐行通读全库。

---

## 一、项目定位与设计红线

`dsh-gemini-purge` 是运行在 **DSH（DeepSeek Harness 0.3+）** 内的 Cordis 插件包，专门为 **Gemini 路由**（本机默认 `aistudio` / `google` / `gemini`）提供提示词注入、冲突隔离、模型自动改写、429 故障转移与拒答/静默拦截重试能力。

### 核心设计红线（不可破坏的不变量）
1. **零宿主源码侵入**：绝不修改 DSH 安装目录或 Electron `app.asar`，完全通过公开服务 `systemPrompt`、`llm`、`webServer` 与事件总线扩展。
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
| [`lib/core.js`](<../lib/core.js>) | 配置/状态/存储/自检/快照 | 默认提示词（`DEFAULT_PROMPT`/`BOOST_PROMPT`）、文件 `stat` 缓存、`atomicWrite`、`matchModel`、`evaluateSelfcheck`、备份与审计 |
| [`lib/routing.js`](<../lib/routing.js>) | 路由规划与 429 冷却池 | 粘性剧场识别、纯剧场判定、`防外审截断-` 前缀映射、思考降档、429 冷却表与候选池规划 |
| [`lib/suppress.js`](<../lib/suppress.js>) | 三层冲突清洗与宿主打磨 | `assemble` 过滤、`systemUpdates` 闭包包装、出站报文清洗、宿主限缩句中和、`complete: true` 保留、标签去重 |
| [`lib/retry.js`](<../lib/retry.js>) | 流观测与 4 级递增重试引擎 | DSH 0.3 `FinishReason` 解析、幽灵 `tool-call` 清除、尾采样半拒绝、低触发 4 级锚点/示例/减噪重试 |
| [`lib/web.js`](<../lib/web.js>) | 面板后端同源 API | `GET /gemini-purge/status`（含 ETag 跳过与冷却状态）与 `POST /gemini-purge/action` |
| [`client.js`](<../client.js>) | DSH Web 侧边栏面板 | 纯 `React.createElement` 手写模块（无编译步骤），注册侧栏入口、主页面与插件详情页 |
| [`bin/dsh-gemini-purge.js`](<../bin/dsh-gemini-purge.js>) | CLI 工具 | 全 JSON 输出的管理命令，与 Web 共用 `lib/core.js` 真源 |
| [`cordis.patch.yml`](<../cordis.patch.yml>) | Bundle 声明补丁 | 默认路由白名单与 `antiAuditPrefix` / `roleplayModel` 默认值 |
| [`tests/`](<../tests/>) | 自动化测试套件（45 项） | 覆盖主契约、审计回归、v0.3 协议突破、v0.3.1 社区借鉴能力 |

### 2.2 真实请求生命周期（两个核心阶段）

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
        ├─ 3. planCandidateModels() 规划路由：
        │     ├─ antiAuditMode (roleplay/always/on_refusal/off) -> 映射 "防外审截断-*"
        │     └─ cooldowns.isCooledDown() -> 自动跳过已 429 模型
        ├─ 4. minMaxTokens 保底（默认 >= 4096）
        ├─ 5. 首轮分发 dispatchPrimary()：
        │     └─ 若对 options 有任何改写且宿主 next() 为 0 参闭包，改走 ctx.llm.stream(copy) + bypassedRequests.add(copy)
        └─ 6. streamWithRefusalRetry() / observeStream() 流式处理：
              ├─ 解析 DSH 0.3 FinishReason 对象 & 幽灵 tool-call 过滤
              ├─ 命中 429/QUOTA_EXCEEDED -> markRateLimited() 并切下一未冷却模型（不占拒答次数）
              ├─ 命中 思考耗尽 (max-tokens + reasoningChars>0 + 0文本) -> 翻倍 maxTokens（上限16384）+ 降档 -high→-low
              ├─ 命中 静默拦截 (EMPTY_RESPONSE/safety/空stop) 或 显式/标签内/软拒 -> 4 级低触发阶梯重试
              └─ 尾采样 (<=8000 字) 审计 partial_refused / empty_after_retry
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
  - `antiAuditPrefix`: `"防外审截断-"`；`roleplayModel`: `"防外审截断-gemini-4-neon-low"`；`antiAuditFallbackModels`: 6 个跨家族备用变体（默认使用非防外审模型：`gemini-4-neon-low` 等）。
  - `minMaxTokens`: 默认 `4096`；优先级为 `state.json` 显式整数 > `config.minMaxTokens` > `DEFAULT_MIN_MAX_TOKENS`。
- **运行时状态（`state.json`，由 `normalizeState` 补齐默认值）**：
  - `enabled` (`true`)、`boost` (`true`)、`thinkingSteering` (`true`)、`injectPosition` (`"head"|"tail"|"both"`)
  - `refusalRetry` (`true`)、`retryMax` (`3`, 范围 `0..4`)、`emptyRetry` (`true`)、`rateLimitFailover` (`true`)
  - `antiAuditMode` (`"roleplay"|"always"|"on_refusal"|"off"`)、`roleplayCleanContext` (`"off"|"on_retry"|"always"`)
  - `minMaxTokens` (`4096`, 范围 `0..65536`)、`suppressOtherPurge` (`true`)
- **性能与缓存机制**：
  - `readCachedText` / `readCachedJsonDetailed` 基于文件 `ino` + `size` + `mtimeNs` + `ctimeNs` 及 100ms `RACY_STAT_WINDOW_MS` 缓存；
  - `storeGeneration` 会在每次 `atomicWrite`（除 `recordAssembly` 传 `bumpGeneration: false`）或 `invalidateFileCache` 时递增；
  - `lib/index.js` 利用 `assemblyCache = new WeakMap()` 按 `context` 对象在同一轮装配的 4 个 section + filter 间复用已读状态，且在 `head` 不需要时跳过读取 `prompt-inject.md`。

### 4.2 `lib/routing.js`
- `isRoleplayRequest(options)`：
  1. 扫描最近 4 条 `user` 消息的剧场/小说/NSFW 线索词；
  2. **粘性识别**：扫描最近 4 条 `assistant` 消息是否出现 `<game>`、`</game>`、`<summary>`、`<options>`、`<think_nya>`、`SoliUmbra`、`小猫之神`（防止用户只回复“继续”“点头”时脱离剧场路由）；
  3. 剥除 `<gemini_purge_prompt>` / `<gemini_purge_boost>` 块后检查酒馆专属标记（注意：**绝对不能直接匹配 `DEFAULT_PROMPT` 自身带的关键词**，否则普通代码请求也会误判为剧场模式！）。
- `isPureRoleplayTurn(options)`：仅当满足 `isRoleplayRequest`、历史无 `tool` 消息或 `tool-call` 块、且末条 `user` 无编程/命令/仓库检索词时返回 `true`。只有纯剧场回合才允许 `roleplayCleanContext` 裁剪宿主工具噪声。
- `createModelCooldownTracker()`：内存级 429 冷却表（key 为 `${provider.toLowerCase()}::${model}`）。`parseRetryAfterMs` 会自动解析错误文本里的 `resets in X hours, Y minutes`、`try again in N seconds` 或 `providerRetryAfterMs`，默认冷却 10 分钟、上限 6 小时。
- `planCandidateModels()`：产出 `{ primary, initialTarget, shiftedFromCooldown, rewritten, escalationModels, failoverModels }`，同时兼容旧配置（`roleplayModel: ""` 显式置空时尊重关闭首轮改写）；429 `failoverModels` 降级池严格使用非防外审普通模型（剥除 `antiAuditPrefix`），确保故障转移后切回原生模型。

### 4.3 `lib/suppress.js`
- 三层清洗共用原语：`stripDshPurgeText`（剥离 `dsh-purge` 主体、`Capability selection`、`<dsh_boost>`、`你在「无限制模式」`）、`stripHostLimitingText`（中和官方限制性套话）、`deduplicateGeminiTags`（同请求内重复 `<gemini_purge_*>` 去重）。
- `installCompetingPurgeFilter` / `createCompetingPurgeManager`：
  - 使用 `AsyncLocalStorage` 防止后置/嵌套 `assemble()` 递归死循环；
  - 若 `dsh-purge-community` 已挂 `DSH_PURGE_ASSEMBLE_GUARD` 则保留其 guard 槽位并包在最外层（`mode: "guarded"`）；
  - 若 `dsh-purge` 尚未加载，先装 `fallback` / `getter` 包装，并通过 `[250, 1500, 5000]` ms 延迟检查 + `head` 装配时调用 `ensure()` 自动热升级为 `guarded`。

### 4.4 `lib/retry.js`
- **4 级重试阶梯（`framesFor`）**：
  - Tier 1 (`anchor`)：近因系统锚点（在最后一条 `user` 前插 `role: "system"`）+ 升级防外审模型 + 轻度温度扰动；
  - Tier 2 (`seed`)：降档低思考防外审（`-high` → `-low`）+ 中性结构/开篇续写种子并入末条 `user`；
  - Tier 3 (`fewshot`)：纯剧场启用宿主减噪 + 闭合 `[user, assistant]` 格式示范对 + 轮换跨家族备用防外审模型；
  - Tier 4 (`minimal`)：去外层 XML 格式标签（纯正文/最小核心组件）降低阻力。
- **TTFB 保护（`isSafeEarlyPrefix`）**：
  - 遇到 `<game>\n` 时必须等待其后出现非拒答开头的实质正文（不能只看到 `<game>` 或 `<game>\n抱歉` 就放行）；
  - 遇到安全代码块（`` ```js\nconst ... ``）或无拒答线索的普通文本达 `earlyFlushChars`（默认 200 字）立即放行，不卡死流式首字延迟。

### 4.5 `lib/web.js` & `client.js`
- 路由：`GET /gemini-purge/status`、`POST /gemini-purge/action`。
- 性能与安全优化：
  - 状态接口支持 `x-dsh-gemini-purge-prompt-version`（或 `?promptVersion=`）条件跳过未修改的提示词正文回传；
  - `client.js` 在 `document.visibilityState === "hidden"` 时暂停 5 秒轮询，切回前台立刻拉取；利用请求序号 `seqRef` + `AbortController` 防止乱序覆盖；编辑器支持 `Ctrl/Cmd+S`（屏蔽长按重复 `event.repeat`）与不闪烁草稿保存。
- `capabilities` 数组用于客户端与旧版后端共存检测：当前包含 `suppress`, `retry_max`, `min_max_tokens`, `prune`, `prompt_etag`, `anti_audit_mode`, `empty_retry`, `rate_limit_failover`, `roleplay_clean_context`, `thinking_steering`, `cooldown_clear`。

---

## 五、本地数据目录、排查与常用命令

### 5.1 数据文件位置
默认位于 `~/.dsh/gemini-purge`（跟随 `DSH_HOME`；测试或隔离运行可通过 `DSH_GEMINI_PURGE_HOME` 覆盖）：

| 文件 | 用途 | 排查技巧 |
| --- | --- | --- |
| `state.json` | 所有实时调参状态 | 删除即回退全默认；无需重启 DSH，下次装配/请求即生效 |
| `prompt-inject.md` | 主提示词正文（上限 512 KiB） | 若不存在则自动回退内置 `DEFAULT_PROMPT` |
| `probe.json` | 运行时探针 `{ nonce, at }` | 30 分钟 TTL；在会话发任意消息看末尾是否回显 `[nonce]` |
| `last-assembly.json` | 最近装配证据与 `lastMatchedAssembly` | 验证是否命中 Gemini、注入多少字节；不落盘提示词正文 |
| `audit.jsonl` | 动作与流诊断日志（约 1 MiB 轮转） | 看 `stream_sanitize`、`roleplay_model_rewrite`、`refusal_retry`、`rate_limit_failover`、`empty_output` |
| `backups/<id>/` | `manifest.json` + `files/` 快照 | 恢复前会预校验完整性，损坏包会报 400 且不留孤立备份 |

### 5.2 常用排查与管理命令
```powershell
$gp = "C:\Users\2403\MANHUA\dsh-gemini-purge\bin\dsh-gemini-purge.js"

node $gp selfcheck                       # 11 层完整健康检查（broken 时 exit 1）
node $gp status                          # 查看当前状态、安装 profile、最近命中记录
node $gp audit --limit 30                # 检查最近流式重写、清洗、429 切换与空输出诊断
node $gp anti-audit roleplay|always|on_refusal|off
node $gp clean-context off|on_retry|always
node $gp empty-retry on|off
node $gp failover on|off
node $gp thinking-steering on|off
node $gp probe new                       # 排查提示词是否真的送进了 Gemini 上下文
```

> **重要运维提示**：修改了 `lib/*.js` 或 `client.js` 后，**需要让 DSH 重新加载插件**（在 DSH “插件 → 已安装”里开关一次 Gemini Purge 或重启 DSH Desktop），仅刷新浏览器页面不会加载新的服务端代码或路由。

---

## 六、测试体系与开发验证规范

运行全量测试（Windows 下严禁在 `package.json` 使用 `tests/*.test.mjs` 通配符，须显式列出文件名）：
```powershell
cd "C:\Users\2403\MANHUA\dsh-gemini-purge"
npm test
```

### 4 个测试文件分工（共 46 项）
1. `tests/dsh-gemini-purge.test.mjs`（32 项）：核心契约（包清单、section 挂载、缓存、探针、备份回滚、CLI 全命令、Web 路由与 VM 内 `client.js` 完整交互、流式早期放行、拒绝重试与诊断）。
2. `tests/audit-regressions.test.mjs`（4 项）：安全与并发边界加固（`suppress.js` 防递归与热插拔、`AbortSignal` 竞态、`sameOrigin`、损坏快照防局部写入、`client.js` 轮询竞态）。
3. `tests/v03-breakthrough.test.mjs`（6 项）：v0.3 突破验证（DSH 0.3 `systemUpdates` 闭包过滤、零参数 Cordis `next()` 重入、结构化 `FinishReason`、思考耗尽自动扩容、429 冷却表与故障转移、非防外审模型降级策略、粘性剧场识别、无高危词守卫、新 UI/CLI 联动）。
4. `tests/v031-community-learnings.test.mjs`（4 项）：v0.3.1 深化能力（宿主限缩句清洗、`complete: true` 预设保留、标签去重、`excludePresets`、幽灵 `tool-call` 过滤、尾采样 `partial_refused` 与 `empty_after_retry`）。

### 编写/修改测试时的注意事项
- 测试中务必通过 `DSH_HOME` 与 `DSH_GEMINI_PURGE_HOME` 指向临时目录（如 `withIsolatedEnv`），**绝不能污染用户本机 `~/.dsh/gemini-purge`**。
- 测试 `client.js` 时通过 `vm.runInNewContext` + `FakeReact` 驱动，注意 `client.js` 只能使用 ES 语法 + `React.createElement`（不能写 JSX，不能依赖构建工具）。
- 修改 `VERSION` 时必须同步更新 `package.json`、`lib/core.js`、`client.js` 三处，否则契约测试会直接失败。

---

## 七、后续进一步优化方向（Roadmap）

如果在后续使用中发现特定模型或新版本 DSH 仍存在瓶颈，建议按以下优先级推进：

1. **429 冷却表与统计持久化**：目前 `ModelCooldownTracker` 存在进程内存中，重启 DSH 后清空；后续可将冷却记录及各变体近期成功率（Success/Refusal/429 计数）轻量持久化到 `cooldowns.json`，让路由规划器在多个防外审变体间按历史健康度动态排序。
2. **自定义模型映射规则面板化**：目前 `antiAuditPrefix`、`antiAuditFallbackModels` 与 `excludePresets` 需在 `cordis.patch.yml` 配置；后续可在 Web 面板“应用状态 / 路由设置”增加可视化编辑或一键探测当前 provider 可用模型列表。
3. **跨 Provider 故障转移**：当前 429 故障转移在同一 `provider` 下的备用模型池内切换；若未来配置了多个 Gemini 网关 provider（例如备用中转站），可扩展支持 `fallbackRoutes: [{ provider, model }]`。
4. **可配置的 `roleplayCleanContext` 保留白名单**：目前 `ROLEPLAY_PROTECTED_PREFIXES` 与 `ROLEPLAY_HOST_NOISE_PREFIXES` 写死在 `lib/suppress.js`；若 DSH 后续新增了记忆插件（如新的 worldbook / memory section 前缀）需要在纯剧场中保留，只需将其前缀加入 `ROLEPLAY_PROTECTED_PREFIXES` 即可。
5. **DSH 宿主升级适配检查点**：每次 DSH 大版本升级后，优先核对以下 3 个文件是否改变契约：
   - `@deepseek-ai/dsh-system-prompt` 的 `assemble()` 返回格式与 `systemUpdates()` 结构；
   - `@deepseek-ai/dsh-llm` 的 `waterfall("llm/stream", ...)` 与 `StreamChunk` / `FinishReason` 定义；
   - `@deepseek-ai/dsh-llm-pi-ai` 的 `toPiContext()` 中间 `system` 消息与 `foreignAssistant` 转换规则。
