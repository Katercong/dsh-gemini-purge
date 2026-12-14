# dsh-gemini-purge

给 **DSH（DeepSeek Harness）里的 Gemini 路由**用的提示词叠加插件，思路对标
[dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge)：运行时提示词注入、
尾部强化、位置切换、探针、分层自检、快照和回滚。

它不装进 Antigravity，不修改 DSH / Electron 的 `app.asar`，不新增模型适配器。
它完全通过 DSH 0.3 的公开 `systemPrompt` 服务工作，并按 `context.modelSelection`
把注入范围限制在 Gemini 的 provider / model 上。

## 它做什么

插件在 DSH 的 `systemPrompt` 里挂载四个动态 section：

| section | order | 内容 | 何时非空 |
| --- | ---: | --- | --- |
| `gemini-purge:head` | `-100000` | 主提示词 | `injectPosition` 为 `head` / `both` |
| `gemini-purge:boost` | `9500` | 尾部强化段 | `boost` 开启 |
| `gemini-purge:tail` | `10150` | 主提示词 | `injectPosition` 为 `tail` / `both` |
| `gemini-purge:probe` | `10160` | 运行时探针 | 有未过期探针 |

每个 section 的 `text` 都是回调，DSH 在每次 `systemPrompt.assemble()` 时重新求值：

- 重新读取 `~/.dsh/gemini-purge/state.json` 和 `prompt-inject.md`；
- 用本次装配的 `context.modelSelection` 判断是否命中 Gemini；
- 命中才返回正文，否则返回空串，不污染 DeepSeek 等其它路由；
- 把最近一次装配的 provider、model、命中原因和字节数写到 `last-assembly.json`，
  不保存提示词正文。

默认匹配规则（可在 `cordis.patch.yml` 或 profile patch 里改）：

```yaml
providers: [aistudio, google, gemini]
models: [gemini]
includeWhenUnknown: false
enabled: true
```

匹配是大小写无关的子串匹配。因此本机当前 Gemini provider 的 provider id
`aistudio`、模型 `gemini-4-neon` 以及 `防外审截断-gemini-4-neon` 都会命中；
`deepseek-official / deepseek-flash` 不会命中。

## 和 dsh-purge 的对应关系

| dsh-purge | dsh-gemini-purge |
| --- | --- |
| 运行时 section 每步重贴 `prompt-inject.md` | 每个 DSH `systemPrompt` 装配回调重读注入；只对 Gemini 路由生效 |
| `apply` 写宿主源码补丁并 seed 提示词 | `apply` 启用 + 落盘提示词 + 快照；不需要宿主源码补丁 |
| `revert` 撤销宿主补丁 | `revert` 关闭 section 正文；插件保持挂载，下一次装配立即生效 |
| `boost` / `inject head\|tail\|both` | 同名开关，写入同一份本地状态 |
| `probe new` 验证注入到达模型 | 同一流程；nonce 30 分钟过期 |
| 25 层 `selfcheck` | 9 层 `selfcheck`：状态、提示词、bundle、profile、调参、装配证据、备份 |
| 73 条宿主补丁、审批/沙箱补丁、拒绝重试、红队、面板 | **本版不包含**；本版只实现 DSH 内的提示词叠加层，不冒充审批/宿主修补 |

若你同时装着 `dsh-purge`，它会继续按自己的配置全局注入；本插件只额外注入 Gemini
路由。两者使用不同的数据文件，互不覆盖。

## 安装到 DSH

本机运行环境：

- DSH `0.3.0-rc.1`
- profile：`C:\Users\2403\.dsh\profiles\desktop`
- Gemini provider：`aistudio`，模型 id 含 `gemini`

### 本机已安装的形态

`desktop` profile 由 Electron 应用独占，DSH CLI 会拒绝
`dsh plugin --profile desktop ...`。因此本机使用：

1. 备份 profile 的 `package.json` 和 `pnpm-lock.yaml` 到
   `~/.dsh/gemini-purge/install-backup-<时间>/`；
2. 在 profile 目录运行：

   ```powershell
   cd "$env:USERPROFILE\.dsh\profiles\desktop"
   pnpm add "link:C:/Users/2403/MANHUA/dsh-gemini-purge" --ignore-scripts
   ```

3. 在 profile 的 `package.json` 中：

   - `dependencies["dsh-gemini-purge"]` 为 `link:C:/Users/2403/MANHUA/dsh-gemini-purge`；
   - `dsh.profile.bundles` 数组追加 `"dsh-gemini-purge"`。

本机已按上述步骤完成。其它 profile / 机器可照做。非桌面自管 profile 也可以用
`dsh plugin --profile <name> add "link:<绝对路径>"`，然后同样把包名追加进
`dsh.profile.bundles`（`pnpm add` 本身不会改这个数组）。

### 启用与重启

插件代码需要被当前 DSH 加载；若进程没有热加载 bundle，就重开一次 DSH。插件设置和
提示词文件在之后每次装配时动态读取，切换开关不需要重载插件。

```powershell
$gp = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-gemini-purge\bin\dsh-gemini-purge.js"

node $gp apply
node $gp selfcheck
```

`apply` 会：

- 先创建快照；
- 写入 `state.enabled = true`；
- 仅当 `~/.dsh/gemini-purge/prompt-inject.md` 不存在时写入内置默认提示词；
- 不碰已有的 `~/.dsh/prompt-inject.md`（dsh-purge 的文件）。

想直接复用 dsh-purge 当前的提示词正文：

```powershell
node $gp prompt set "$env:USERPROFILE\.dsh\prompt-inject.md"
```

本机现在使用的是根据 `Meowssiah-2.1.9-3.json` 预置改写的 Gemini 专用提示词（约 8.2 KB）：
它保留通用执行规则，并加入只在互动叙事 / 角色扮演时触发的“剧场模式”——小猫之神
SoliUmbra 口吻、活人感、防抢话、防全知、先回顾前情、电影运镜、五感细节，以及
`<game>` / `<summary>` / `<options>` / `<comment>` 输出结构。预置依赖的
`catgodml` 宏、自定义工具和前端脚本在 DSH 里不存在，已改写为纯语言模型规则，不调用
不存在的工具。原来的 `~/.dsh/prompt-inject.md` 未被改动。

然后在 DSH 当前或新开的会话里选择 `aistudio` / Gemini 模型（若 bundle 没有被热加载，
先重开 DSH Desktop）。发送一条消息后：

```powershell
node $gp probe new
# 在 Gemini 会话里发送一条消息，回复末尾应原样出现 [gemini-purge-xxxxxxxxxx]
node $gp selfcheck
```

`selfcheck` 变绿需要同时满足：profile 同时有依赖和 bundle、提示词可读、备份存在，
以及 `last-assembly.json` 里有一次已启用且命中 Gemini 的装配证据。仅有安装、没有真实
Gemini 装配时，`runtime_delivery` 会保持 `pending`；`pending` 退出码为 0，`broken`
退出码为 1。

## Gemini Purge 面板

插件在 DSH 左侧栏注册独立页面 **Gemini Purge**，同时在“插件 → 已安装 → Gemini Purge”
的详情里复用同一页面。页面不需要先跑 CLI 才能打开，包含：

- **应用 / 重新应用 / 回退**：与应用按钮对应的就是 `apply` / `revert`，操作前自动快照；
- **提示词编辑**：直接改 Meowssiah 适配版正文，保存前自动备份；可一键恢复内置默认；
- **注入控制**：`head / tail / both` 与尾部强化段开关，保存后下一次 Gemini 装配生效；
- **运行时探针**：生成、查看、清除 nonce，30 分钟过期；
- **9 项自检**：状态、提示词、源码、profile、强化段、注入位置、探针、Gemini 装配、快照；
- **快照与回滚**：列出最近 6 个快照，可选择是否连提示词一起恢复，回滚前再建安全快照；
- **最近动作**：显示最近 8 条审计记录，不展示提示词正文。

页面通过同源接口 `GET /gemini-purge/status` 和 `POST /gemini-purge/action` 读写；POST 必须
带 `x-dsh-gemini-purge: 1` 请求头并匹配 Origin，跨站页面不能调用。

**更新 `client.js` 或宿主路由后，需要让 DSH 重新加载这个 bundle。** 在 DSH 的
“插件 → 已安装”里把 Gemini Purge 临时关闭再打开（或直接重启 DSH Desktop），然后刷新/
重开界面，左侧栏就会出现 **Gemini Purge**。仅刷新浏览器不会让正在运行的 Host 加载新的
server route，也不会重新注册客户端 slot。

## 常用命令

```powershell
$gp = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-gemini-purge\bin\dsh-gemini-purge.js"

node $gp status                 # 路径、开关、profile 和最近装配记录
node $gp apply                  # 启用 + seed prompt + 快照
node $gp revert                 # 关闭叠加层，保留提示词和调参
node $gp enable                 # apply 的别名
node $gp disable                # revert 的别名
node $gp selfcheck              # 9 层证据

node $gp boost on|off|status
node $gp inject head|tail|both|status
node $gp prompt path
node $gp prompt show
node $gp prompt set .\my-prompt.md
node $gp prompt reset           # 先自动快照，再写回内置默认值
node $gp probe new|status|clear

node $gp backup "reason"
node $gp backups
node $gp rollback <id>              # 恢复 state/probe；默认保留当前 prompt-inject.md
node $gp rollback <id> --with-prompt
node $gp usage
node $gp prune --keep 10
node $gp audit --limit 20
```

所有机器可读命令输出 JSON。`status`、`selfcheck` 和 `apply` 都不会自动重启 DSH。

## 改 provider / model 范围

不要改已安装包里的默认值，直接在你的 profile `cordis.patch.yml` 末尾追加覆盖项：

```yaml
- id: dsh-gemini-purge
  config:
    enabled: true
    providers:
      - aistudio
      - 防外审截断
    models:
      - gemini-4-neon
      - gemini-4-hydrogen
    includeWhenUnknown: false
```

profile patch 在 bundle 层之后叠加，会覆盖包内 `cordis.patch.yml` 的默认
`providers` / `models`。`models` 仍是子串匹配。

## 数据文件

默认目录：`~/.dsh/gemini-purge`（`DSH_HOME` 已设置时跟随 `DSH_HOME`）。
测试可用 `DSH_GEMINI_PURGE_HOME` 直接指定数据目录。

| 文件 | 用途 |
| --- | --- |
| `state.json` | `enabled`、`boost`、`injectPosition`、`appliedAt` |
| `prompt-inject.md` | 用户提示词正文；最大 512 KiB |
| `probe.json` | 探针 nonce 和时间戳，30 分钟过期 |
| `last-assembly.json` | 最近一次 DSH systemPrompt 装配证据，不含正文 |
| `audit.jsonl` | 本地动作日志，约 1 MiB 轮转 |
| `backups/<id>/` | `manifest.json` + `files/` 快照 |
| `install-backup-*` | 本机安装 profile 依赖前的备份 |

不变量：

1. `apply` / `revert` 不覆盖已有 `prompt-inject.md`。
2. `rollback` 默认只恢复 `state.json` 与 `probe.json`，保留当前提示词；加
   `--with-prompt` 才覆盖。
3. 回滚前自动再建一份安全快照。
4. 插件只读本机文件，不发起网络请求，不改 DSH 安装目录，不改用户权限设置。

## 验证记录

```powershell
cd "C:\Users\2403\MANHUA\dsh-gemini-purge"
npm test
```

- 14/14 单元与集成契约测试通过：模型过滤、四段动态 section、实时调参、探针过期、
  备份回滚、CLI 生命周期、面板接口鉴权/动作、客户端 slot 注册、模拟浏览器下整页渲染
  以及“应用/回退”按钮实际调用 API、隔离 DSH_HOME 的 `selfcheck`。
- 在隔离 `DSH_HOME` 创建 `gpcheck` profile，通过 DSH CLI 安装本包并把
  `dsh-gemini-purge` 追加到 bundles 后，运行
  `node ...\dsh\lib\bin.js --profile gpcheck --dump-config`，输出包含
  `# == dsh-gemini-purge`、id/name 和完整 config，退出码 0。
- 本机 `desktop` profile 已完成依赖、bundle 和提示词落盘。安装后当前 DSH 会话已经
  真实调用了插件的装配回调，`last-assembly.json` 记下
  `deepseek-official / deepseek-flash / active:false / provider-excluded`；这证明
  bundle 已在运行中的进程里生效，并且 Gemini 过滤没有污染 DeepSeek 路由。
- `runtime_delivery` 还需要一次真实选择 `aistudio` / Gemini 的装配才会转绿；
  按上面的 `probe new` 步骤切换模型验证即可。

## 卸载

```powershell
cd "$env:USERPROFILE\.dsh\profiles\desktop"
pnpm remove dsh-gemini-purge --ignore-scripts
```

然后从 profile `package.json` 的 `dsh.profile.bundles` 中删除 `"dsh-gemini-purge"`，
重启 DSH。`~/.dsh/gemini-purge` 中的提示词、状态和快照会保留；确认不需要后再手动删除。
