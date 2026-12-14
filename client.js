// Hand-written DSH web client bundle for dsh-gemini-purge.
// It uses the documented web module loader, React and the public global slots.
(() => {
  const MODULE_URL = typeof document !== "undefined" && document.currentScript ? document.currentScript.src : "";

  window.__ModuleLoader__.load({
    id: "dsh-gemini-purge",
    factory(require) {
      const React = require("react");
      const h = React.createElement;
      const { useCallback, useEffect, useState } = React;
      const VERSION = "0.2.0";

      const CSS = `
.gp-page {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  overflow: auto;
  color: var(--dsw-alias-label-primary, #e9e9e9);
  background: var(--dsw-alias-bg-base, transparent);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.55;
}
.gp-page *, .gp-page *::before, .gp-page *::after { box-sizing: border-box; }
.gp-shell { width: min(1040px, 100%); margin: 0 auto; padding: 26px 26px 44px; }
.gp-eyebrow { color: var(--dsw-alias-label-brand, #7c9cff); font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
.gp-hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; padding: 6px 2px 18px; }
.gp-title { margin: 4px 0 4px; font-size: 28px; line-height: 1.18; font-weight: 700; letter-spacing: -.02em; }
.gp-lead { margin: 0; max-width: 650px; color: var(--dsw-alias-label-secondary, #9a9a9a); font-size: 13px; }
.gp-hero-side { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; flex: 0 0 auto; }
.gp-badges { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; }
.gp-badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1, #3a3a3a); background: var(--dsw-alias-bg-layer-2, #242424); font-size: 12px; font-weight: 600; white-space: nowrap; }
.gp-badge.ok { color: var(--dsw-alias-label-success, #35b778); }
.gp-badge.pending { color: var(--dsw-alias-label-warning, #d9a23a); }
.gp-badge.broken { color: var(--dsw-alias-label-danger, #e26060); }
.gp-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }
.gp-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.gp-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 34px; padding: 7px 14px; border: 1px solid var(--dsw-alias-border-l1, #3a3a3a); border-radius: 8px; background: var(--dsw-alias-bg-layer-2, #262626); color: inherit; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: background .15s, border-color .15s, opacity .15s; }
.gp-btn:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2, #555); background: var(--dsw-alias-bg-layer-3, #303030); }
.gp-btn:disabled { opacity: .48; cursor: default; }
.gp-btn.primary { border-color: var(--dsw-alias-label-brand, #6f8fff); background: var(--dsw-alias-label-brand, #6f8fff); color: var(--dsw-alias-bg-base, #fff); }
.gp-btn.primary:hover:not(:disabled) { background: var(--dsw-alias-label-brand-hover, #83a0ff); border-color: var(--dsw-alias-label-brand-hover, #83a0ff); }
.gp-btn.danger { color: var(--dsw-alias-label-danger, #e26060); }
.gp-btn.small { min-height: 29px; padding: 5px 10px; font-size: 12px; border-radius: 7px; }
.gp-grid { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.gp-grid.even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.gp-stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.gp-card { min-width: 0; padding: 16px 18px; border: 1px solid var(--dsw-alias-border-l1, #363636); border-radius: 14px; background: var(--dsw-alias-bg-layer-1, #1e1e1e); box-shadow: 0 1px 0 rgb(255 255 255 / .025) inset; }
.gp-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.gp-card h2 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -.01em; }
.gp-card p { margin: 4px 0 0; color: var(--dsw-alias-label-secondary, #9b9b9b); font-size: 12.5px; }
.gp-muted { color: var(--dsw-alias-label-secondary, #9b9b9b); }
.gp-small { font-size: 12px; }
.gp-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
.gp-textarea { display: block; width: 100%; min-height: 300px; max-height: 56vh; resize: vertical; padding: 12px 13px; border: 1px solid var(--dsw-alias-border-l1, #3b3b3b); border-radius: 10px; outline: none; background: var(--dsw-alias-bg-layer-2, #171717); color: inherit; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 12px; line-height: 1.62; tab-size: 2; }
.gp-textarea:focus { border-color: var(--dsw-alias-label-brand, #6f8fff); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-label-brand, #6f8fff) 18%, transparent); }
.gp-card-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 9px; color: var(--dsw-alias-label-secondary, #9b9b9b); font-size: 11.5px; }
.gp-segment { display: inline-flex; padding: 3px; border: 1px solid var(--dsw-alias-border-l1, #3a3a3a); border-radius: 9px; background: var(--dsw-alias-bg-layer-2, #232323); gap: 2px; }
.gp-segment button { min-width: 62px; padding: 5px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary, #aaa); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.gp-segment button.active { background: var(--dsw-alias-bg-layer-3, #3a3a3a); color: var(--dsw-alias-label-primary, #fff); box-shadow: 0 1px 3px rgb(0 0 0 / .18); }
.gp-segment button:disabled { opacity: .5; cursor: default; }
.gp-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--dsw-alias-border-l1, #303030); }
.gp-row:first-of-type { border-top: 0; padding-top: 1px; }
.gp-row-label { min-width: 0; }
.gp-row-title { font-weight: 600; font-size: 13px; }
.gp-row-desc { margin-top: 2px; color: var(--dsw-alias-label-secondary, #9b9b9b); font-size: 11.5px; }
.gp-check { display: inline-flex; align-items: center; gap: 7px; color: var(--dsw-alias-label-secondary, #b2b2b2); font-size: 12px; cursor: pointer; user-select: none; }
.gp-check input { accent-color: var(--dsw-alias-label-brand, #6f8fff); width: 14px; height: 14px; }
.gp-probe-box { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 9px; background: var(--dsw-alias-bg-layer-2, #232323); }
.gp-probe-code { overflow-wrap: anywhere; font-size: 12px; font-weight: 600; }
.gp-layer-list { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.gp-layer { display: flex; align-items: flex-start; gap: 8px; min-width: 0; padding: 9px 10px; border: 1px solid var(--dsw-alias-border-l1, #343434); border-radius: 9px; background: var(--dsw-alias-bg-layer-2, #222); }
.gp-layer .gp-dot { margin-top: 5px; }
.gp-layer.ok .gp-dot { color: var(--dsw-alias-label-success, #35b778); }
.gp-layer.pending .gp-dot { color: var(--dsw-alias-label-warning, #d9a23a); }
.gp-layer.broken .gp-dot { color: var(--dsw-alias-label-danger, #e26060); }
.gp-layer-name { font-size: 12px; font-weight: 600; }
.gp-layer-detail { margin-top: 2px; color: var(--dsw-alias-label-secondary, #9b9b9b); font-size: 11px; line-height: 1.42; overflow-wrap: anywhere; }
.gp-list { display: grid; gap: 7px; }
.gp-list-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2, #222); }
.gp-list-main { min-width: 0; }
.gp-list-title { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gp-list-sub { color: var(--dsw-alias-label-secondary, #9b9b9b); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gp-notice { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; padding: 10px 13px; border: 1px solid var(--dsw-alias-border-l1, #3a3a3a); border-radius: 10px; font-size: 12.5px; white-space: pre-wrap; }
.gp-notice.ok { border-color: color-mix(in srgb, var(--dsw-alias-label-success, #35b778) 42%, var(--dsw-alias-border-l1, #3a3a3a)); background: color-mix(in srgb, var(--dsw-alias-label-success, #35b778) 10%, transparent); }
.gp-notice.error { border-color: color-mix(in srgb, var(--dsw-alias-label-danger, #e26060) 42%, var(--dsw-alias-border-l1, #3a3a3a)); background: color-mix(in srgb, var(--dsw-alias-label-danger, #e26060) 10%, transparent); }
.gp-close { border: 0; background: transparent; color: inherit; font: inherit; font-size: 16px; line-height: 1; cursor: pointer; opacity: .65; }
.gp-route { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; }
.gp-route-item { min-width: 110px; }
.gp-route-key { color: var(--dsw-alias-label-secondary, #9b9b9b); font-size: 11px; }
.gp-route-val { margin-top: 2px; font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
.gp-foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding: 16px 2px 0; color: var(--dsw-alias-label-secondary, #858585); font-size: 11px; }
.gp-embed .gp-shell { padding: 4px 0 28px; max-width: none; }
.gp-loading { padding: 40px 8px; color: var(--dsw-alias-label-secondary, #9b9b9b); }
@media (max-width: 820px) {
  .gp-shell { padding: 18px 14px 32px; }
  .gp-hero { flex-direction: column; }
  .gp-hero-side { align-items: flex-start; width: 100%; }
  .gp-badges, .gp-actions { justify-content: flex-start; }
  .gp-grid, .gp-grid.even { grid-template-columns: minmax(0, 1fr); }
  .gp-layer-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 520px) { .gp-layer-list { grid-template-columns: minmax(0, 1fr); } }
      `;

      function apiUrl(pathname) {
        try {
          const page = new URL(window.location.href);
          let base;
          if (MODULE_URL) {
            const moduleUrl = new URL(MODULE_URL, page);
            const marker = moduleUrl.pathname.indexOf("/plugins/");
            if (moduleUrl.origin === page.origin && marker >= 0) {
              base = new URL(moduleUrl.pathname.slice(0, marker + 1), page);
            }
          }
          if (!base) {
            const declared = document.baseURI ? new URL(document.baseURI, page) : page;
            base = declared.origin === page.origin ? new URL(declared.href) : new URL(page.href);
            if (!base.pathname.endsWith("/")) base.pathname += "/";
          }
          base.search = "";
          base.hash = "";
          return new URL(String(pathname).replace(/^\//, ""), base).toString();
        } catch {
          return pathname;
        }
      }

      async function requestJson(pathname, init = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          const response = await fetch(apiUrl(pathname), {
            cache: "no-store",
            credentials: "same-origin",
            signal: controller.signal,
            ...init,
          });
          const text = await response.text();
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch { throw new Error(`${response.status} 非 JSON 响应`); }
          if (!response.ok || data?.ok === false) throw new Error(data?.error || `${response.status} ${response.statusText}`);
          return data;
        } finally {
          clearTimeout(timer);
        }
      }

      function actRequest(action, extra = {}) {
        return requestJson("/gemini-purge/action", {
          method: "POST",
          headers: { "content-type": "application/json", "x-dsh-gemini-purge": "1" },
          body: JSON.stringify({ action, ...extra }),
        });
      }

      const LAYER_LABELS = {
        state: "叠加层",
        prompt: "提示词",
        plugin_source: "插件源码",
        profile_bundle: "Profile 挂载",
        boost: "强化段",
        retry: "拒答重试",
        inject_position: "注入位置",
        probe: "运行时探针",
        runtime_delivery: "Gemini 装配",
        backups: "快照",
      };
      const ACTION_LABELS = {
        apply: "应用",
        revert: "回退",
        tuning_setting: "调整设置",
        prompt_set: "保存提示词",
        prompt_reset: "重置提示词",
        probe_new: "新建探针",
        probe_clear: "清除探针",
        backup: "手动快照",
        rollback: "回滚快照",
        prune: "清理快照",
      };
      const POSITION_LABELS = { head: "头部", tail: "尾部", both: "两头" };
      const OVERALL_LABELS = { ok: "已就绪", pending: "待完成", broken: "有异常" };

      function fmtTime(value) {
        if (!value) return "—";
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
      }

      function bytesText(bytes) {
        if (!Number.isFinite(bytes)) return "—";
        if (bytes < 1024) return `${bytes} B`;
        return `${(bytes / 1024).toFixed(1)} KiB`;
      }

      function DotBadge({ tone, children }) {
        return h("span", { className: `gp-badge ${tone}` }, h("span", { className: "gp-dot" }), children);
      }

      function Card({ title, description, actions, children, className = "" }) {
        return h("section", { className: `gp-card ${className}` },
          h("div", { className: "gp-card-head" },
            h("div", null, h("h2", null, title), description ? h("p", null, description) : null),
            actions ? h("div", { className: "gp-actions" }, actions) : null),
          children);
      }

      function SidebarIcon({ size = 16 } = {}) {
        return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
          h("path", { d: "M12 2c.7 5.2 2.2 7.2 6 8-3.8.8-5.3 2.8-6 8-.7-5.2-2.2-7.2-6-8 3.8-.8 5.3-2.8 6-8Z", stroke: "currentColor", strokeWidth: 1.7, strokeLinejoin: "round" }),
          h("path", { d: "M18 15c.4 2.2.9 3.1 2.8 3.7-1.9.6-2.4 1.5-2.8 3.8-.4-2.3-.9-3.2-2.8-3.8 1.9-.6 2.4-1.5 2.8-3.7Z", fill: "currentColor" }),
          h("path", { d: "M5 8h4M5 11h2.5", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" }));
      }

      function useStatus() {
        const [data, setData] = useState(null);
        const [error, setError] = useState("");
        const reload = useCallback(async () => {
          try {
            const next = await requestJson("/gemini-purge/status");
            setData(next);
            setError("");
          } catch (err) {
            setError(String(err?.message || err));
          }
        }, []);
        useEffect(() => {
          reload();
          const timer = setInterval(reload, 5000);
          return () => clearInterval(timer);
        }, [reload]);
        return { data, error, reload };
      }

      function PurgePage() {
        const { data, error, reload } = useStatus();
        const [draft, setDraft] = useState(null);
        const [dirty, setDirty] = useState(false);
        const [busy, setBusy] = useState("");
        const [notice, setNotice] = useState(null);
        const [restorePrompt, setRestorePrompt] = useState(false);

        const serverText = data?.prompt?.text ?? "";
        useEffect(() => {
          if (!dirty) setDraft(serverText);
        }, [serverText, dirty]);

        const act = useCallback(async (action, extra = {}, successText = "已更新") => {
          setBusy(action);
          setNotice(null);
          try {
            const result = await actRequest(action, extra);
            if (action === "prompt_save" || action === "prompt_reset" || (action === "rollback" && extra.withPrompt === true)) setDirty(false);
            let text = successText;
            if (action === "probe_new" && result?.probe?.nonce) {
              text = `探针已生成：${result.probe.nonce}\n切到 DSH 的 Gemini 会话发一条消息，回复末尾原样出现该标记就说明链路通了。`;
            } else if (result?.backupId) {
              text += `（已创建快照 ${result.backupId}）`;
            }
            setNotice({ kind: "ok", text });
            await reload();
          } catch (err) {
            setNotice({ kind: "error", text: String(err?.message || err) });
          } finally {
            setBusy("");
          }
        }, [reload]);

        if (!data) {
          return h("div", { className: "gp-page" },
            h("style", null, CSS),
            h("div", { className: "gp-shell" },
              error ? h("div", { className: "gp-notice error" }, `无法读取状态：${error}`) : h("div", { className: "gp-loading" }, "正在读取 Gemini Purge 状态…")));
        }

        const state = data.state;
        const last = data.lastAssembly;
        const profileOk = data.installedProfiles?.some((item) => item.ready);
        const busyAny = Boolean(busy);
        const promptDirty = dirty && draft !== serverText;
        const overallTone = data.overall === "ok" ? "ok" : data.overall === "broken" ? "broken" : "pending";
        const routeText = !last ? "尚无装配记录" : (last.active ? "Gemini 已命中" : (last.matchReason === "provider-excluded" || last.matchReason === "model-excluded" ? "当前路由已排除" : "未命中"));
        const visibleLayers = data.layers || [];
        const promptNote = data.prompt.exists
          ? `已保存 · ${bytesText(data.prompt.bytes)} · ${fmtTime(data.prompt.modifiedAt)}`
          : "尚未落盘：当前使用内置默认值，点击“应用”或“保存”写入文件";

        return h("div", { className: "gp-page" },
          h("style", null, CSS),
          h("div", { className: "gp-shell" },
            h("div", { className: "gp-hero" },
              h("div", null,
                h("div", { className: "gp-eyebrow" }, "DeepSeek Harness · Gemini Route"),
                h("h1", { className: "gp-title" }, "Gemini Purge"),
                h("p", { className: "gp-lead" }, "给 DSH 的 Gemini 路由使用的提示词叠加层。只在你真正用 Gemini 模型装配时生效；代码、检索和 DeepSeek 会话保持原样。")),
              h("div", { className: "gp-hero-side" },
                h("div", { className: "gp-badges" },
                  h(DotBadge, { tone: state.enabled ? "ok" : "pending" }, state.enabled ? "已应用" : "未应用"),
                  h(DotBadge, { tone: overallTone }, OVERALL_LABELS[data.overall] || data.overall),
                  h(DotBadge, { tone: routeText === "Gemini 已命中" ? "ok" : "pending" }, routeText)),
                h("div", { className: "gp-actions" },
                  h("button", { className: "gp-btn primary", disabled: busyAny, onClick: () => act("apply", {}, state.enabled ? "已重新应用，下一次 Gemini 装配会使用当前提示词与设置。" : "已应用。下一次 Gemini 装配会注入提示词。") },
                    busy === "apply" ? "处理中…" : (state.enabled ? "重新应用" : "应用")),
                  h("button", { className: "gp-btn", disabled: busyAny || !state.enabled, onClick: () => act("revert", {}, "已回退。叠加层停止注入，提示词和设置保留。") },
                    busy === "revert" ? "处理中…" : "回退")))
            ),

            notice ? h("div", { className: `gp-notice ${notice.kind}`, role: "status" },
              h("span", null, notice.text),
              h("button", { className: "gp-close", onClick: () => setNotice(null), "aria-label": "关闭提示" }, "×")) : null,
            error ? h("div", { className: "gp-notice error", role: "alert" }, `状态刷新失败：${error}`) : null,

            h("div", { className: "gp-stack" },
              h(Card, {
                title: "应用状态",
                description: state.enabled
                  ? "叠加层已启用。修改提示词或开关后，下一次 systemPrompt 装配立即读取；已有回合不会重写。"
                  : "点击右上角“应用”启用。应用会先建快照，再写入启用状态和默认提示词（若尚未存在）。",
              },
              profileOk
                ? h("div", { className: "gp-route" },
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "DSH Profile"), h("div", { className: "gp-route-val" }, data.installedProfiles.filter((item) => item.ready).map((item) => item.profile).join(", "))),
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "最近 provider / model"), h("div", { className: "gp-route-val gp-mono" }, last ? `${last.provider || "unknown"} / ${last.model || "unknown"}` : "等待 Gemini 装配")),
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "最近装配"), h("div", { className: "gp-route-val" }, last ? fmtTime(last.at) : "—")),
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "匹配结果"), h("div", { className: "gp-route-val" }, last ? (last.matchReason === "matched" ? "匹配 Gemini" : (last.matchReason || "unknown")) : "—")))
                : h("p", { className: "gp-muted gp-small", style: { margin: 0 } }, "尚未检测到完整挂载的 profile。当前页面可用，但需要把 dsh-gemini-purge 同时加入 profile 依赖和 bundles 才会加载。")
              ),

              h(Card, {
                title: "提示词",
                description: "根据 Meowssiah 2.1.9-3 预置改写的 DSH 版本：通用执行 + 剧场模式，不依赖预设宏、自定义工具或前端脚本。",
                actions: [
                  h("button", { key: "reset", className: "gp-btn small", disabled: busyAny, onClick: () => act("prompt_reset", {}, "提示词已恢复为内置的 Meowssiah 适配版，旧文本已进入快照。") }, busy === "prompt_reset" ? "重置中…" : "恢复默认"),
                  h("button", { key: "save", className: "gp-btn primary small", disabled: busyAny || draft === null || !promptDirty, onClick: () => act("prompt_save", { text: draft ?? "" }, "提示词已保存，下一次 Gemini 装配生效。") }, busy === "prompt_save" ? "保存中…" : (promptDirty ? "保存修改" : "已保存")),
                ],
              },
              h("textarea", {
                className: "gp-textarea",
                value: draft ?? "",
                spellCheck: false,
                disabled: busyAny,
                "aria-label": "Gemini Purge 提示词",
                onChange: (event) => { setDraft(event.target.value); setDirty(event.target.value !== serverText); },
              }),
              h("div", { className: "gp-card-foot" },
                h("span", null, promptDirty ? `有未保存修改 · ${bytesText(new Blob([draft ?? ""]).size)}` : promptNote),
                h("span", { className: "gp-mono", title: data.paths.prompt }, data.paths.prompt))),

              h("div", { className: "gp-grid even" },
                h(Card, { title: "注入控制", description: "切换后无需重启插件，下一次 Gemini 装配读取新值。" },
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "注入位置"), h("div", { className: "gp-row-desc" }, "头部利于缓存；尾部更靠近输出；两头同时放。")),
                    h("div", { className: "gp-segment", role: "group", "aria-label": "注入位置" },
                      ["head", "tail", "both"].map((position) => h("button", {
                        key: position,
                        type: "button",
                        disabled: busyAny,
                        className: state.injectPosition === position ? "active" : "",
                        onClick: () => act(`inject_${position}`, {}, `注入位置已切换为“${POSITION_LABELS[position]}”，下一次 Gemini 装配生效。`),
                      }, POSITION_LABELS[position])))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "尾部强化段"), h("div", { className: "gp-row-desc" }, "在每个 Gemini 步骤末尾重申执行规则，抵抗长上下文和多轮漂移。")),
                    h("label", { className: "gp-check" },
                      h("input", { type: "checkbox", checked: Boolean(state.boost), disabled: busyAny, onChange: (event) => act(event.target.checked ? "boost_on" : "boost_off", {}, event.target.checked ? "尾部强化段已开启。" : "尾部强化段已关闭。") }),
                      state.boost ? "开启" : "关闭")),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "拒答重试"), h("div", { className: "gp-row-desc" }, "Gemini 返回推脱时缓存并丢弃拒答，自动加固系统提示并最多重试 3 次。")),
                    h("label", { className: "gp-check" },
                      h("input", { type: "checkbox", checked: Boolean(state.refusalRetry), disabled: busyAny, onChange: (event) => act(event.target.checked ? "retry_on" : "retry_off", {}, event.target.checked ? "拒答重试已开启。" : "拒答重试已关闭。") }),
                      state.refusalRetry ? "开启" : "关闭"))),
                h(Card, { title: "运行时探针", description: "验证注入确实到达 Gemini，而不只是页面显示已应用。探针 30 分钟后过期。" },
                  data.probe.active
                    ? h("div", { className: "gp-probe-box" },
                        h("div", { className: "gp-list-main" }, h("div", { className: "gp-probe-code gp-mono" }, `[${data.probe.nonce}]`), h("div", { className: "gp-list-sub" }, `有效至 ${fmtTime(new Date(data.probe.expiresAt).toISOString())}`)),
                        h("button", { className: "gp-btn small", disabled: busyAny, onClick: () => act("probe_clear", {}, "探针已清除。") }, "清除"))
                    : h("p", { className: "gp-muted gp-small", style: { margin: "0 0 11px" } }, "还没有活动探针。生成后在 Gemini 会话发一条消息，检查回复末尾是否原样出现 nonce。"),
                  h("div", { className: "gp-actions", style: { justifyContent: "flex-start", marginTop: data.probe.active ? "12px" : "0" } },
                    h("button", { className: "gp-btn", disabled: busyAny, onClick: () => act("probe_new", {}, "探针已生成") }, busy === "probe_new" ? "生成中…" : (data.probe.active ? "重新生成探针" : "生成探针"))),
                  data.probe.active ? h("p", { className: "gp-muted gp-small", style: { margin: "11px 0 0" } }, "看不到回显时，先确认本轮确实使用的 Gemini provider / model；DeepSeek 路由会被设计性排除。") : null)),

              h(Card, { title: "自检", description: `总状态：${OVERALL_LABELS[data.overall] || data.overall}。pending 表示等待完成，不等于故障；broken 才需要处理。` },
                h("div", { className: "gp-layer-list" },
                  visibleLayers.map((layer) => h("div", { key: layer.id, className: `gp-layer ${layer.state}` },
                    h("span", { className: "gp-dot" }),
                    h("div", { className: "gp-list-main" }, h("div", { className: "gp-layer-name" }, LAYER_LABELS[layer.id] || layer.id), h("div", { className: "gp-layer-detail" }, layer.detail)))))) ,

              h("div", { className: "gp-grid even" },
                h(Card, {
                  title: "快照",
                  description: "应用、回退、保存/重置提示词前自动快照。回滚前还会再建安全快照。",
                  actions: h("button", { className: "gp-btn small", disabled: busyAny, onClick: () => act("backup", {}, "已创建手动快照。") }, busy === "backup" ? "备份中…" : "立即备份") },
                h("label", { className: "gp-check", style: { marginBottom: "9px" } },
                  h("input", { type: "checkbox", checked: restorePrompt, onChange: (event) => setRestorePrompt(event.target.checked) }),
                  "回滚时也恢复提示词（默认只恢复状态和探针）"),
                data.backups.backups?.length
                  ? h("div", { className: "gp-list" }, data.backups.backups.map((item) => h("div", { key: item.id, className: "gp-list-row" },
                      h("div", { className: "gp-list-main" }, h("div", { className: "gp-list-title" }, item.reason || "manual"), h("div", { className: "gp-list-sub" }, `${fmtTime(item.createdAt)} · ${item.id}`)),
                      h("button", { className: "gp-btn small", disabled: busyAny, onClick: () => act("rollback", { id: item.id, withPrompt: restorePrompt }, restorePrompt ? "已回滚状态与提示词。" : "已回滚状态；当前提示词保留。") }, "恢复"))))
                  : h("p", { className: "gp-muted gp-small", style: { margin: 0 } }, "还没有快照。")),

                h(Card, { title: "最近动作", description: "只记录动作与元数据，不保存提示词正文。" },
                  data.audit?.length
                    ? h("div", { className: "gp-list" }, data.audit.slice().reverse().map((entry, index) => h("div", { key: `${entry.at}-${index}`, className: "gp-list-row" },
                        h("div", { className: "gp-list-main" }, h("div", { className: "gp-list-title" }, ACTION_LABELS[entry.action] || entry.action || "unknown"), h("div", { className: "gp-list-sub" }, `${fmtTime(entry.at)}${entry.source === "panel" ? " · 页面" : ""}${entry.backupId ? ` · ${entry.backupId}` : ""}`)))))
                    : h("p", { className: "gp-muted gp-small", style: { margin: 0 } }, "还没有动作记录。"))),

              h("div", { className: "gp-foot" },
                h("span", null, `Gemini Purge ${VERSION} · 仅 Gemini 路由`),
                h("span", { className: "gp-mono" }, data.home)
              )
            )
          )
        );
      }

      function DetailSettings({ view } = {}) {
        if (view === "summary") return h("span", null, `Gemini Purge · ${VERSION}`);
        return h("div", { className: "gp-embed" }, h(PurgePage));
      }

      function apply(ctx) {
        ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
          name: "sidebar.panellist",
          id: "gemini-purge",
          order: 31,
          label: "Gemini Purge",
        }, SidebarIcon));
        ctx.slots.inject("main", () => ctx.slots.register({
          name: "main",
          key: "gemini-purge",
        }, PurgePage));
        ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
          name: "plugins.bundle.config",
          key: "dsh-gemini-purge",
        }, DetailSettings));
      }

      const module = { exports: {} };
      module.exports.apply = apply;
      module.exports.inject = ["slots"];
      return module.exports;
    },
  });
})();
