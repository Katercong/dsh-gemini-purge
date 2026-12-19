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
      const useRef = typeof React.useRef === "function"
        ? React.useRef
        : ((initial) => useState(() => ({ current: initial }))[0]);
      const VERSION = "0.3.4";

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
.gp-segment.compact button { min-width: 34px; padding: 5px 8px; }
.gp-segment button.active { background: var(--dsw-alias-bg-layer-3, #3a3a3a); color: var(--dsw-alias-label-primary, #fff); box-shadow: 0 1px 3px rgb(0 0 0 / .18); }
.gp-segment button:disabled { opacity: .5; cursor: default; }
.gp-inline-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; }
.gp-input, .gp-select { min-height: 29px; padding: 4px 8px; border: 1px solid var(--dsw-alias-border-l1, #3a3a3a); border-radius: 7px; background: var(--dsw-alias-bg-layer-2, #232323); color: inherit; font: inherit; font-size: 12px; }
.gp-input { width: 82px; text-align: right; }
.gp-input:focus, .gp-select:focus { outline: none; border-color: var(--dsw-alias-label-brand, #6f8fff); }
.gp-routing { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1, #303030); display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-start; }
.gp-cooldown-row { flex: 1 0 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--dsw-alias-label-warning, #d9a23a) 40%, var(--dsw-alias-border-l1, #3a3a3a)); border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-label-warning, #d9a23a) 10%, transparent); font-size: 12px; }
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

      async function requestJson(pathname, init = {}, externalSignal = null) {
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          try { controller?.abort(); } catch { /* best effort */ }
        }, 20000);
        const onExternalAbort = () => {
          try { controller?.abort(); } catch { /* best effort */ }
        };
        if (externalSignal) {
          if (externalSignal.aborted) {
            clearTimeout(timer);
            throw Object.assign(new Error("aborted"), { name: "AbortError" });
          }
          externalSignal.addEventListener?.("abort", onExternalAbort, { once: true });
        }
        try {
          const response = await fetch(apiUrl(pathname), {
            cache: "no-store",
            credentials: "same-origin",
            ...(controller ? { signal: controller.signal } : {}),
            ...init,
          });
          const text = await response.text();
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch { throw new Error(`${response.status} 非 JSON 响应`); }
          if (!response.ok || data?.ok === false) throw new Error(data?.error || `${response.status} ${response.statusText}`);
          return data;
        } catch (err) {
          if (externalSignal?.aborted && !timedOut) {
            throw Object.assign(new Error("aborted"), { name: "AbortError" });
          }
          if (timedOut) {
            throw new Error("请求超时（20s）");
          }
          throw err;
        } finally {
          clearTimeout(timer);
          externalSignal?.removeEventListener?.("abort", onExternalAbort);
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
        suppress_other_purge: "冲突过滤",
        inject_position: "注入位置",
        probe: "运行时探针",
        runtime_delivery: "Gemini 装配",
        backups: "快照",
      };
      const ACTION_LABELS = {
        apply: "应用",
        revert: "回退",
        enable: "启用",
        disable: "停用",
        tuning_setting: "调整设置",
        prompt_set: "保存提示词",
        prompt_reset: "重置提示词",
        probe_new: "新建探针",
        probe_clear: "清除探针",
        backup: "手动快照",
        rollback: "回滚快照",
        prune: "清理快照",
        assemble_filter: "冲突过滤安装",
        assemble_filter_error: "冲突过滤异常",
        stream_sanitize: "出站冲突清洗",
        roleplay_model_rewrite: "防外审模型改写",
        rate_limit_failover: "429 模型切换",
        cooldowns_cleared: "清空冷却",
        refusal_retry: "触发拒答重试",
        refusal_retry_skipped: "跳过辅助尾重试",
        refusal_retry_outcome: "重试结果",
        recovery_run_finish: "恢复运行终态",
        retry_transform: "重试请求整形",
        anti_audit_alias_unavailable: "防外审别名不可用",
        mid_stream_continue: "半途截断续写",
        retry_hook_error: "重试钩子异常",
        empty_output: "空输出诊断",
        stream_error: "流式异常",
        stream_aborted: "流已中止",
      };
      const SETTING_LABELS = {
        boost: "尾部强化",
        refusalRetry: "拒答重试",
        retryMax: "最大重试",
        maxContinuations: "半途续写",
        suppressOtherPurge: "过滤 dsh-purge",
        minMaxTokens: "最小输出预算",
        injectPosition: "注入位置",
        antiAuditMode: "防外审策略",
        emptyRetry: "静默/空输出重试",
        rateLimitFailover: "429 故障转移",
        roleplayCleanContext: "剧场减噪",
        thinkingSteering: "思维链定向",
        plainTextRescue: "纯文本救援",
        requestReframe: "入站自然化改写",
        historyPolicy: "重试历史策略",
      };
      const OUTCOME_LABELS = {
        clean: "一次成功",
        recovered: "重试成功",
        refused: "仍拒答",
        partial_refused: "半拒答",
        empty_after_retry: "重试后薄弱",
        retry_error: "重试失败",
        aborted: "已中止",
        stream_error: "流错误",
      };
      const POSITION_LABELS = { head: "头部", tail: "尾部", both: "两头" };
      const ANTI_AUDIT_LABELS = { roleplay: "仅剧场首轮", always: "全部首轮", on_refusal: "不映射（兼容）", off: "关闭" };
      const CLEAN_CONTEXT_LABELS = { off: "关闭", on_retry: "重试时", always: "始终" };
      const PLAIN_TEXT_RESCUE_LABELS = { off: "关闭", on_retry: "重试时" };
      const REQUEST_REFRAME_LABELS = { off: "关闭", on_retry: "每次重试", on_blocked: "拦截后重试" };
      const HISTORY_POLICY_LABELS = { keep: "保持", quarantine_refusals: "隔离旧拒答", narrow_on_retry: "收窄重试上下文" };
      const RETRY_REASON_LABELS = {
        empty_thinking_exhausted: "思考耗尽",
        safety_block: "外审拦截",
        empty_output: "空输出",
      };
      const OVERALL_LABELS = { ok: "已就绪", pending: "待完成", broken: "有异常" };
      const MIN_TOKEN_PRESETS = [0, 4096, 8192, 16384];

      function safeText(value) {
        if (value == null) return "";
        if (typeof value === "string") return value;
        if (typeof value === "number" || typeof value === "boolean") return String(value);
        if (typeof value === "object") {
          if (typeof value.message === "string" && value.message) return value.message;
          try {
            const json = JSON.stringify(value);
            return json && json !== "{}" ? json : "";
          } catch {
            return "";
          }
        }
        return String(value);
      }

      function fmtTime(value) {
        if (!value) return "—";
        if (typeof value === "object" && !(value instanceof Date)) return safeText(value) || "—";
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? (safeText(value) || "—") : date.toLocaleString();
      }

      function fmtCooldown(item) {
        if (!item || typeof item !== "object") return "";
        const model = safeText(item.model) || "unknown";
        let ms = Number(item.remainingMs);
        if (!Number.isFinite(ms) && Number.isFinite(Number(item.until))) {
          ms = Number(item.until) - Date.now();
        }
        const mins = Number.isFinite(ms) && ms > 0 ? Math.max(1, Math.ceil(ms / 60000)) : 0;
        return mins > 0 ? `${model} (${mins} 分钟)` : model;
      }

      function byteLength(text) {
        const value = String(text ?? "");
        if (typeof Blob === "function") return new Blob([value]).size;
        if (typeof TextEncoder === "function") return new TextEncoder().encode(value).length;
        return value.length;
      }

      function bytesText(bytes) {
        if (!Number.isFinite(bytes) || bytes < 0) return "—";
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
        return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
      }

      function formatAuditDetail(entry) {
        if (!entry || typeof entry !== "object") return "格式异常记录";
        const parts = [fmtTime(entry.at)];
        if (entry.source === "panel") parts.push("页面");
        switch (entry.action) {
          case "tuning_setting": {
            const keyName = typeof entry.key === "string" ? entry.key : safeText(entry.key);
            const key = SETTING_LABELS[keyName] || keyName;
            if (key) parts.push(`${key}=${safeText(entry.value)}`);
            break;
          }
          case "prompt_set":
            if (Number.isFinite(entry.bytes)) parts.push(bytesText(entry.bytes));
            break;
          case "probe_new":
            if (entry.nonce) {
              const nonce = safeText(entry.nonce);
              if (nonce) parts.push(`[${nonce}]`);
            }
            break;
          case "prune":
            if (Number.isFinite(entry.removed)) parts.push(`删 ${entry.removed} 留 ${safeText(entry.keep)}`);
            break;
          case "rollback":
            if (entry.withPrompt) parts.push("含提示词");
            break;
          case "assemble_filter":
            parts.push(entry.installed ? (safeText(entry.mode) ? `已安装 (${safeText(entry.mode)})` : "已安装") : "未安装");
            if (entry.installed && entry.upgraded) parts.push("热升级");
            break;
          case "stream_sanitize": {
            const blocks = Number.isFinite(entry.strippedBlocks) ? entry.strippedBlocks : (safeText(entry.strippedBlocks) || 0);
            parts.push(`清洗 ${blocks} 块 (${bytesText(entry.strippedChars)})`);
            if (entry.strippedTools) {
              const tools = safeText(entry.strippedTools);
              if (tools) parts.push(`精简 ${tools} 工具`);
            }
            break;
          }
          case "rate_limit_failover": {
            const from = safeText(entry.from);
            const to = safeText(entry.to);
            if (from && to) parts.push(`${from} → ${to}`);
            else if (to) parts.push(to);
            if (entry.reason === "cooldown_skip") parts.push("冷却避让");
            else if (entry.status) {
              const status = safeText(entry.status);
              if (status) parts.push(`HTTP ${status}`);
            }
            break;
          }
          case "cooldowns_cleared": {
            const cleared = safeText(entry.cleared ?? 0) || "0";
            parts.push(`清除 ${cleared} 项`);
            break;
          }
          case "roleplay_model_rewrite": {
            const from = safeText(entry.from);
            const to = safeText(entry.to);
            if (from && to) parts.push(`${from} → ${to}`);
            const mode = safeText(entry.mode);
            if (mode) parts.push(`策略=${mode}`);
            break;
          }
          case "refusal_retry": {
            const reasonKey = typeof entry.reason === "string" ? entry.reason : "";
            parts.push(RETRY_REASON_LABELS[reasonKey] || "拒答");
            parts.push(`第 ${safeText(entry.attempt ?? "?") || "?"} 次 (${safeText(entry.frame) || "anchor"})`);
            const from = safeText(entry.from);
            const to = safeText(entry.to);
            if (from && to) parts.push(`${from} → ${to}`);
            else if (entry.model) parts.push(safeText(entry.model));
            if (entry.maxTokens) {
              const maxTokens = safeText(entry.maxTokens);
              if (maxTokens) parts.push(`maxTokens=${maxTokens}`);
            }
            if (entry.signal) parts.push(`规则 ${safeText(entry.signal)}`);
            break;
          }
          case "refusal_retry_skipped":
            if (entry.reason === "auxiliary_tail") parts.push("辅助尾部不改写");
            if (entry.kind) parts.push(safeText(entry.kind));
            break;
          case "recovery_run_finish": {
            const outcome = safeText(entry.outcome);
            parts.push(OUTCOME_LABELS[outcome] || outcome);
            if (entry.mode) parts.push(safeText(entry.mode));
            if (entry.retries) parts.push(`重试 ${safeText(entry.retries)}`);
            if (entry.failovers) parts.push(`切换 ${safeText(entry.failovers)}`);
            if (entry.continuations) parts.push(`续写 ${safeText(entry.continuations)}`);
            if (entry.finalModel) parts.push(safeText(entry.finalModel));
            break;
          }
          case "refusal_retry_outcome": {
            const outcomeKey = typeof entry.outcome === "string" ? entry.outcome : "";
            parts.push(OUTCOME_LABELS[outcomeKey] || safeText(entry.outcome));
            if (entry.attempt) parts.push(`第 ${safeText(entry.attempt)} 次`);
            if (entry.failovers) parts.push(`切换 ${safeText(entry.failovers)} 次`);
            if (entry.outcome === "recovered" && entry.chars) parts.push(`${safeText(entry.chars)} 字`);
            if (entry.rateLimited) parts.push("HTTP 429");
            else if (entry.status) parts.push(`HTTP ${safeText(entry.status)}`);
            if (entry.error) parts.push(safeText(entry.error));
            break;
          }
          case "empty_output":
            parts.push(entry.thinkingExhausted ? "思考耗尽" : "空正文");
            if (entry.reasoningChars) parts.push(`思考 ${safeText(entry.reasoningChars)} 字`);
            if (entry.maxTokens) parts.push(`maxTokens=${safeText(entry.maxTokens)}`);
            if (entry.finishReason) parts.push(safeText(entry.finishReason));
            break;
          case "mid_stream_continue":
            if (entry.count) parts.push(`第 ${safeText(entry.count)} 次`);
            if (entry.reason) parts.push(safeText(entry.reason));
            if (entry.chars) parts.push(`已吐 ${safeText(entry.chars)} 字`);
            if (entry.model) parts.push(safeText(entry.model));
            break;
          case "retry_transform": {
            if (Array.isArray(entry.reframe) && entry.reframe.length) parts.push(`改写 ${entry.reframe.join(",")}`);
            if (entry.historyPolicy) parts.push(`历史=${safeText(entry.historyPolicy)} 删 ${safeText(entry.historyDropped ?? 0)} 条`);
            if (entry.contextClean) parts.push(`剧场减噪 ${safeText(entry.contextClean.strippedTools ?? 0)} 工具`);
            if (entry.textOnlyRescue) parts.push(`纯文本救援 剥 ${safeText(entry.textOnlyRescue.strippedTools ?? 0)} 工具`);
            if (entry.to) parts.push(`→ ${safeText(entry.to)}`);
            break;
          }
          case "anti_audit_alias_unavailable":
            parts.push("别名表未收录");
            if (entry.model) parts.push(safeText(entry.model));
            break;
          case "stream_error":
            parts.push(entry.rateLimited ? "HTTP 429 限流" : (safeText(entry.status) ? `HTTP ${safeText(entry.status)}` : "流异常"));
            if (entry.phase) parts.push(safeText(entry.phase));
            if (entry.error) parts.push(safeText(entry.error));
            break;
          case "stream_aborted":
            if (entry.phase) parts.push(safeText(entry.phase));
            if (entry.error) parts.push(safeText(entry.error));
            break;
          case "assemble_filter_error":
          case "retry_hook_error":
            if (entry.error) parts.push(safeText(entry.error));
            break;
          default:
            break;
        }
        if (entry.backupId) parts.push(safeText(entry.backupId));
        return parts.map((item) => safeText(item)).filter(Boolean).join(" · ");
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
        const [refreshing, setRefreshing] = useState(false);
        const seqRef = useRef(0);
        const mountedRef = useRef(true);
        const inFlightRef = useRef(null);
        const promptCacheRef = useRef({ version: "", text: "" });

        const reload = useCallback(async ({ forceFull = false, manual = false, background = false } = {}) => {
          if (background && inFlightRef.current) return null;
          const seq = ++seqRef.current;
          if (inFlightRef.current?.controller) {
            try { inFlightRef.current.controller.abort(); } catch { /* best effort */ }
          }
          const controller = typeof AbortController === "function" ? new AbortController() : null;
          const token = { seq, controller };
          inFlightRef.current = token;
          if (manual) setRefreshing(true);
          try {
            const headers = !forceFull && promptCacheRef.current.version
              ? { "x-dsh-gemini-purge-prompt-version": promptCacheRef.current.version }
              : undefined;
            const next = await requestJson("/gemini-purge/status", headers ? { headers } : {}, controller?.signal);
            if (!mountedRef.current || seq !== seqRef.current) return null;
            if (next && next.prompt) {
              if (next.prompt.unchanged === true && typeof next.prompt.text !== "string") {
                next.prompt = { ...next.prompt, text: promptCacheRef.current.text };
              } else if (typeof next.prompt.text === "string") {
                promptCacheRef.current = {
                  version: typeof next.prompt.version === "string" ? next.prompt.version : "",
                  text: next.prompt.text,
                };
              }
            }
            setData(next);
            setError("");
            return next;
          } catch (err) {
            if (err?.name === "AbortError" || !mountedRef.current || seq !== seqRef.current) return null;
            setError(String(err?.message || err));
            return null;
          } finally {
            if (inFlightRef.current === token) inFlightRef.current = null;
            if (mountedRef.current && seq === seqRef.current) {
              setRefreshing(false);
            }
          }
        }, []);

        useEffect(() => {
          mountedRef.current = true;
          reload({ forceFull: true });
          const poll = () => {
            if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
            reload({ background: true });
          };
          const timer = setInterval(poll, 5000);
          const onVisibility = () => {
            if (typeof document === "undefined" || document.visibilityState !== "hidden") reload({ background: true });
          };
          const canListenVisibility = typeof document !== "undefined" && typeof document.addEventListener === "function";
          if (canListenVisibility) document.addEventListener("visibilitychange", onVisibility);
          return () => {
            mountedRef.current = false;
            clearInterval(timer);
            if (canListenVisibility && typeof document.removeEventListener === "function") {
              document.removeEventListener("visibilitychange", onVisibility);
            }
            try { inFlightRef.current?.controller?.abort(); } catch { /* best effort */ }
            inFlightRef.current = null;
          };
        }, [reload]);

        return { data, error, refreshing, reload };
      }

      function PurgePage() {
        const { data, error, refreshing, reload } = useStatus();
        const [draft, setDraft] = useState(null);
        const [dirty, setDirty] = useState(false);
        const [busy, setBusy] = useState("");
        const [notice, setNotice] = useState(null);
        const [restorePrompt, setRestorePrompt] = useState(false);
        const [pruneKeep, setPruneKeep] = useState(10);
        const [customTokens, setCustomTokens] = useState("");
        const mountedRef = useRef(true);
        const busyRef = useRef(false);

        useEffect(() => {
          mountedRef.current = true;
          return () => { mountedRef.current = false; };
        }, []);

        const hasData = Boolean(data);
        const serverText = data?.prompt?.text ?? "";
        useEffect(() => {
          if (hasData && !dirty) setDraft(serverText);
        }, [hasData, serverText, dirty]);

        const serverMinTokens = data?.routing?.minMaxTokens ?? data?.state?.minMaxTokens ?? 4096;
        useEffect(() => {
          setCustomTokens(String(serverMinTokens));
        }, [serverMinTokens]);

        const act = useCallback(async (action, extra = {}, successText = "已更新") => {
          if (busyRef.current) return;
          busyRef.current = true;
          setBusy(action);
          setNotice(null);
          try {
            const result = await actRequest(action, extra);
            if (!mountedRef.current) return;
            const syncPrompt = action === "prompt_save" || action === "prompt_reset" || (action === "rollback" && extra.withPrompt === true);
            let text = successText;
            if (action === "probe_new" && result?.probe?.nonce) {
              text = `探针已生成：${result.probe.nonce}\n切到 DSH 的 Gemini 会话发一条消息，回复末尾原样出现该标记就说明链路通了。`;
            } else if (action === "prune" && Array.isArray(result?.removed)) {
              text = result.removed.length > 0
                ? `已清理 ${result.removed.length} 个旧快照，保留 ${result.kept} 个（${bytesText(result.bytes)}）。`
                : `没有需要清理的快照（当前保留 ${result.kept} 个）。`;
            } else if (action === "clear_cooldowns") {
              const cleared = Number(result?.cleared);
              text = Number.isFinite(cleared)
                ? (cleared > 0 ? `已清空 ${cleared} 项 429 模型冷却状态。` : "当前没有需要清空的模型冷却记录。")
                : successText;
            } else if (result?.backupId) {
              text += `（已创建快照 ${result.backupId}）`;
            }
            const fresh = await reload({ forceFull: syncPrompt });
            if (!mountedRef.current) return;
            if (fresh) {
              if (syncPrompt) {
                setDraft(fresh.prompt?.text ?? (action === "prompt_save" ? String(extra.text ?? "") : ""));
                setDirty(false);
              }
              setNotice({ kind: "ok", text });
            } else {
              setNotice({ kind: "error", text: `${text}\n但状态刷新失败，请点击右上角“刷新”同步最新状态。` });
            }
          } catch (err) {
            if (!mountedRef.current) return;
            const msg = String(err?.message || err);
            const friendly = /^unknown action:/i.test(msg)
              ? `当前运行中的 DSH 宿主版本暂不支持此操作（${action}），请重载插件或重启 DSH 后再试。`
              : msg;
            setNotice({ kind: "error", text: friendly });
          } finally {
            busyRef.current = false;
            if (mountedRef.current) setBusy("");
          }
        }, [reload]);

        if (!data) {
          return h("div", { className: "gp-page" },
            h("style", null, CSS),
            h("div", { className: "gp-shell" },
              error ? h("div", { className: "gp-notice error" }, `无法读取状态：${error}`) : h("div", { className: "gp-loading" }, "正在读取 Gemini Purge 状态…")));
        }

        const state = data.state || {};
        const last = data.lastAssembly || null;
        const lastMatched = data.lastMatchedAssembly || last?.lastMatchedAssembly || (last?.active && last?.matchReason === "matched" ? last : null);
        const routing = data.routing || null;
        const caps = Array.isArray(data.capabilities) ? data.capabilities : [];
        const retryMax = Number.isInteger(state.retryMax) ? state.retryMax : 3;
        const maxContinuations = Number.isInteger(state.maxContinuations) ? state.maxContinuations : 2;
        const minMaxTokens = Number.isInteger(routing?.minMaxTokens)
          ? routing.minMaxTokens
          : (Number.isInteger(state.minMaxTokens) ? state.minMaxTokens : 4096);
        const suppressOtherPurge = state.suppressOtherPurge !== false;
        const antiAuditMode = state.antiAuditMode || routing?.antiAuditMode || "roleplay";
        const emptyRetry = state.emptyRetry !== false;
        const rateLimitFailover = state.rateLimitFailover !== false;
        const roleplayCleanContext = state.roleplayCleanContext || "on_retry";
        const thinkingSteering = state.thinkingSteering !== false;
        const plainTextRescue = state.plainTextRescue === "on_retry" ? "on_retry" : "off";
        const requestReframe = ["off", "on_retry", "on_blocked"].includes(state.requestReframe) ? state.requestReframe : "off";
        const historyPolicy = ["keep", "quarantine_refusals", "narrow_on_retry"].includes(state.historyPolicy) ? state.historyPolicy : "keep";
        const cooldowns = Array.isArray(data.cooldowns) ? data.cooldowns : [];
        const profileOk = data.installedProfiles?.some((item) => item.ready);
        const busyAny = Boolean(busy);
        const editorText = draft === null ? serverText : draft;
        const promptDirty = dirty && editorText !== serverText;
        const legacyHost = !Array.isArray(data.capabilities);
        const editorChars = editorText.length;
        const editorLines = editorText ? editorText.split(/\r?\n/).length : 0;
        const editorBytes = byteLength(editorText);
        const overallTone = data.overall === "ok" ? "ok" : data.overall === "broken" ? "broken" : "pending";
        const routeBadge = last?.active
          ? { tone: "ok", label: "Gemini 已命中" }
          : lastMatched
            ? { tone: "ok", label: "Gemini 已验证" }
            : (last && (last.matchReason === "provider-excluded" || last.matchReason === "model-excluded"))
              ? { tone: "pending", label: "当前路由已排除" }
              : { tone: "pending", label: "尚无装配记录" };
        const visibleLayers = data.layers || [];
        const promptNote = data.prompt?.exists
          ? `已保存 · ${bytesText(data.prompt.bytes)} · ${fmtTime(data.prompt.modifiedAt)}`
          : "尚未落盘：当前使用内置默认值，点击“应用”或“保存”写入文件";
        const trimmedCustomTokens = String(customTokens ?? "").trim();
        const parsedCustomTokens = /^\d+$/.test(trimmedCustomTokens) ? Number(trimmedCustomTokens) : NaN;
        const customTokensValid = Number.isInteger(parsedCustomTokens) && parsedCustomTokens >= 0 && parsedCustomTokens <= 65536;

        return h("div", { className: "gp-page" },
          h("style", null, CSS),
          h("div", { className: "gp-shell" },
            h("div", { className: "gp-hero" },
              h("div", null,
                h("div", { className: "gp-eyebrow" }, "DeepSeek Harness · Gemini Route"),
                h("h1", { className: "gp-title" }, "Gemini Purge"),
                h("p", { className: "gp-lead" }, "给 DSH 的 Gemini 路由使用的提示词与重试请求整形叠加层。只在你真正用 Gemini 模型装配时生效；重试、降档、纯文本救援与 429 切换只使用原生模型，代码、检索和 DeepSeek 会话保持原样。")),
              h("div", { className: "gp-hero-side" },
                h("div", { className: "gp-badges" },
                  h(DotBadge, { tone: state.enabled ? "ok" : "pending" }, state.enabled ? "已应用" : "未应用"),
                  h(DotBadge, { tone: overallTone }, OVERALL_LABELS[data.overall] || data.overall),
                  h(DotBadge, { tone: "ok" }, `v${VERSION}`),
                  h(DotBadge, { tone: routeBadge.tone }, routeBadge.label)),
                h("div", { className: "gp-actions" },
                  h("button", { className: "gp-btn", disabled: busyAny || refreshing, onClick: () => reload({ forceFull: true, manual: true }) },
                    refreshing ? "刷新中…" : "刷新"),
                  h("button", { className: "gp-btn primary", disabled: busyAny, onClick: () => act("apply", {}, state.enabled ? "已重新应用，下一次 Gemini 装配会使用当前提示词与设置。" : "已应用。下一次 Gemini 装配会注入提示词。") },
                    busy === "apply" ? "处理中…" : (state.enabled ? "重新应用" : "应用")),
                  h("button", { className: "gp-btn", disabled: busyAny || !state.enabled, onClick: () => act("revert", {}, "已回退。叠加层停止注入，提示词和设置保留。") },
                    busy === "revert" ? "处理中…" : "回退")))
            ),

            notice ? h("div", { className: `gp-notice ${notice.kind}`, role: "status" },
              h("span", null, notice.text),
              h("button", { className: "gp-close", onClick: () => setNotice(null), "aria-label": "关闭提示" }, "×")) : null,
            error ? h("div", { className: "gp-notice error", role: "alert" }, `状态刷新失败：${error}`) : null,
            legacyHost ? h("div", { className: "gp-notice", role: "status" }, "当前 DSH 宿主仍在运行旧版插件后端，部分新增控制项（冲突过滤、重试次数、输出预算）需重载插件或重启 DSH 后生效。") : null,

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
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "最近命中 Gemini"), h("div", { className: "gp-route-val gp-mono" }, lastMatched ? `${lastMatched.provider || "unknown"} / ${lastMatched.model || "unknown"}` : "等待 Gemini 装配")),
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "最近一次装配"), h("div", { className: "gp-route-val gp-mono" }, last ? `${last.provider || "unknown"} / ${last.model || "unknown"}` : "—")),
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "装配时间"), h("div", { className: "gp-route-val" }, last ? fmtTime(last.at) : "—")),
                    h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "匹配结果"), h("div", { className: "gp-route-val" }, last ? (last.matchReason === "matched" ? "匹配 Gemini" : (last.matchReason || "unknown")) : "—")))
                : h("p", { className: "gp-muted gp-small", style: { margin: 0 } }, "尚未检测到完整挂载的 profile。当前页面可用，但需要把 dsh-gemini-purge 同时加入 profile 依赖和 bundles 才会加载。"),
              (routing || cooldowns.length > 0)
                ? h("div", { className: "gp-routing" },
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "匹配 Providers"), h("div", { className: "gp-route-val gp-mono" }, (routing.providers || []).join(", ") || "—")) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "匹配 Models"), h("div", { className: "gp-route-val gp-mono" }, (routing.models || []).join(", ") || "—")) : null,
                    (routing && (routing.excludeProviders?.length || routing.excludeModels?.length))
                      ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "排除规则"), h("div", { className: "gp-route-val gp-mono" }, [
                          routing.excludeProviders?.length ? `p:${routing.excludeProviders.join(",")}` : "",
                          routing.excludeModels?.length ? `m:${routing.excludeModels.join(",")}` : "",
                        ].filter(Boolean).join(" · ")))
                      : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "剧场改写目标"), h("div", { className: "gp-route-val gp-mono" }, routing.roleplayModel || "关闭")) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "防外审前缀"), h("div", { className: "gp-route-val gp-mono" }, routing.antiAuditPrefix || "关闭")) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "首轮防外审策略"), h("div", { className: "gp-route-val" }, ANTI_AUDIT_LABELS[antiAuditMode] || antiAuditMode)) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "纯文本救援"), h("div", { className: "gp-route-val" }, PLAIN_TEXT_RESCUE_LABELS[plainTextRescue] || plainTextRescue)) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "入站自然化改写"), h("div", { className: "gp-route-val" }, REQUEST_REFRAME_LABELS[requestReframe] || requestReframe)) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "重试历史策略"), h("div", { className: "gp-route-val" }, HISTORY_POLICY_LABELS[historyPolicy] || historyPolicy)) : null,
                    routing ? h("div", { className: "gp-route-item" }, h("div", { className: "gp-route-key" }, "最小输出预算"), h("div", { className: "gp-route-val gp-mono" }, minMaxTokens > 0 ? String(minMaxTokens) : "关闭")) : null,
                    cooldowns.length > 0
                      ? h("div", { className: "gp-cooldown-row" },
                          h("div", { className: "gp-list-main" },
                            h("div", { className: "gp-route-key" }, "429 冷却中的模型"),
                            h("div", { className: "gp-route-val gp-mono" }, cooldowns.map(fmtCooldown).filter(Boolean).join(" · "))),
                          h("button", {
                            type: "button",
                            className: "gp-btn small",
                            disabled: busyAny,
                            onClick: () => act("clear_cooldowns", {}, "已清空 429 模型冷却状态。"),
                          }, busy === "clear_cooldowns" ? "清空中…" : "清空冷却"))
                      : null)
                : null
              ),

              h(Card, {
                title: "提示词",
                description: "根据 Meowssiah 2.1.9-3 预置改写的 DSH 版本：通用执行 + 剧场模式 + 二次元视觉工坊，不依赖预设宏、自定义工具或前端脚本。",
                actions: [
                  h("button", {
                    key: "discard",
                    className: "gp-btn small",
                    disabled: busyAny || !promptDirty,
                    onClick: () => { setDraft(serverText); setDirty(false); },
                  }, "放弃修改"),
                  h("button", {
                    key: "reset",
                    className: "gp-btn small",
                    disabled: busyAny,
                    onClick: () => act("prompt_reset", {}, "提示词已恢复为内置的 Meowssiah 适配版，旧文本已进入快照。"),
                  }, busy === "prompt_reset" ? "重置中…" : "恢复默认"),
                  h("button", {
                    key: "save",
                    className: "gp-btn primary small",
                    disabled: busyAny || !promptDirty,
                    onClick: () => act("prompt_save", { text: editorText }, "提示词已保存，下一次 Gemini 装配生效。"),
                  }, busy === "prompt_save" ? "保存中…" : (promptDirty ? "保存修改" : "已保存")),
                ],
              },
              h("textarea", {
                className: "gp-textarea",
                value: editorText,
                spellCheck: false,
                disabled: busyAny,
                "aria-label": "Gemini Purge 提示词",
                onChange: (event) => { setDraft(event.target.value); setDirty(event.target.value !== serverText); },
                onKeyDown: (event) => {
                  if ((event.ctrlKey || event.metaKey) && String(event.key || "").toLowerCase() === "s") {
                    event.preventDefault();
                    if (!event.repeat && !busyAny && promptDirty) {
                      act("prompt_save", { text: editorText }, "提示词已保存，下一次 Gemini 装配生效。");
                    }
                  }
                },
              }),
              h("div", { className: "gp-card-foot" },
                h("span", null, promptDirty
                  ? `有未保存修改 · ${editorChars} 字 · ${editorLines} 行 · ${bytesText(editorBytes)} · Ctrl/Cmd+S 保存`
                  : `${promptNote} · ${editorChars} 字 · ${editorLines} 行`),
                h("span", { className: "gp-mono", title: data.paths?.prompt || "" }, data.paths?.prompt || ""))),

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
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "过滤冲突 dsh-purge"), h("div", { className: "gp-row-desc" }, "在 Gemini 路由移除冲突的 dsh-purge / dshpg-* sections；DeepSeek 路由不受影响。")),
                    h("label", { className: "gp-check" },
                      h("input", { type: "checkbox", checked: suppressOtherPurge, disabled: busyAny, onChange: (event) => act(event.target.checked ? "suppress_on" : "suppress_off", {}, event.target.checked ? "已开启冲突 dsh-purge 过滤。" : "已关闭冲突 dsh-purge 过滤。") }),
                      suppressOtherPurge ? "开启" : "关闭")),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "拒答重试"), h("div", { className: "gp-row-desc" }, `仅控制显式与软拒答：缓冲检出拒答时丢弃该段并最多重试 ${retryMax} 次。关闭后不重试拒答；空输出重试、429 切换和续写仍按各自开关工作。`)),
                    h("label", { className: "gp-check" },
                      h("input", { type: "checkbox", checked: Boolean(state.refusalRetry), disabled: busyAny, onChange: (event) => act(event.target.checked ? "retry_on" : "retry_off", {}, event.target.checked ? "拒答重试已开启。" : "拒答重试已关闭。") }),
                      state.refusalRetry ? "开启" : "关闭")),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "最大重试次数"), h("div", { className: "gp-row-desc" }, "控制拒答重试轮数（0–4）；0 相当于仅检测不重试。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "最大重试次数" },
                      [0, 1, 2, 3, 4].map((count) => h("button", {
                        key: count,
                        type: "button",
                        disabled: busyAny || !state.refusalRetry,
                        className: retryMax === count ? "active" : "",
                        onClick: () => act("retry_max", { value: count }, `最大重试次数已设为 ${count}。`),
                      }, String(count))))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "半途截断续写"), h("div", { className: "gp-row-desc" }, "独立于拒答重试：正文流出后遇安全截断、maxTokens 或未闭合代码块时，自动续写的次数上限（0–2）；工具或未知辅助尾部不续写，去重与闭合标签依赖模型遵循续写指令。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "半途截断续写次数" },
                      [0, 1, 2].map((count) => h("button", {
                        key: count,
                        type: "button",
                        disabled: busyAny,
                        className: maxContinuations === count ? "active" : "",
                        onClick: () => act("max_continuations", { value: count }, count === 0 ? "半途截断自动续写已关闭。" : `半途截断续写上限已设为 ${count} 次。`),
                      }, String(count))))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "最小输出预算"), h("div", { className: "gp-row-desc" }, "为 Gemini 思考模型保底 maxTokens，防止思考耗尽导致空正文（0 为关闭）。")),
                    h("div", { className: "gp-inline-controls" },
                      h("div", { className: "gp-segment compact", role: "group", "aria-label": "最小输出预算预设" },
                        MIN_TOKEN_PRESETS.map((preset) => h("button", {
                          key: preset,
                          type: "button",
                          disabled: busyAny,
                          className: minMaxTokens === preset ? "active" : "",
                          onClick: () => {
                            setCustomTokens(String(preset));
                            act("min_max_tokens", { value: preset }, preset === 0 ? "已关闭最小输出预算限制。" : `最小输出预算已设为 ${preset}。`);
                          },
                        }, preset === 0 ? "关闭" : String(preset)))),
                      h("input", {
                        type: "number",
                        min: 0,
                        max: 65536,
                        step: 512,
                        className: "gp-input gp-mono",
                        value: customTokens,
                        disabled: busyAny,
                        "aria-label": "自定义最小 maxTokens",
                        onChange: (event) => setCustomTokens(event.target.value),
                        onKeyDown: (event) => {
                          if (event.key === "Enter" && !busyAny && customTokensValid && parsedCustomTokens !== minMaxTokens) {
                            event.preventDefault();
                            act("min_max_tokens", { value: parsedCustomTokens }, parsedCustomTokens === 0 ? "已关闭最小输出预算限制。" : `最小输出预算已设为 ${parsedCustomTokens}。`);
                          }
                        },
                      }),
                      h("button", {
                        type: "button",
                        className: "gp-btn small",
                        disabled: busyAny || !customTokensValid || parsedCustomTokens === minMaxTokens,
                        onClick: () => act("min_max_tokens", { value: parsedCustomTokens }, parsedCustomTokens === 0 ? "已关闭最小输出预算限制。" : `最小输出预算已设为 ${parsedCustomTokens}。`),
                      }, "设定"))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "思维链定向"), h("div", { className: "gp-row-desc" }, "在尾部强化段加入思考收敛协议，减少 Gemini 思考链内自审或打转。")),
                    h("label", { className: "gp-check" },
                      h("input", {
                        type: "checkbox",
                        checked: thinkingSteering,
                        disabled: !state.boost || busyAny,
                        onChange: (event) => act(event.target.checked ? "thinking_steering_on" : "thinking_steering_off", {}, event.target.checked ? "思维链定向已开启。" : "思维链定向已关闭。"),
                      }),
                      thinkingSteering ? "开启" : "关闭")),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "纯文本救援"), h("div", { className: "gp-row-desc" }, "仅在重试、无工具历史、非工程回合剥离工具声明，并优先降为原生 -low 模型；工程与工具回合保持原样。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "纯文本救援" },
                      ["off", "on_retry"].map((mode) => h("button", {
                        key: mode,
                        type: "button",
                        disabled: busyAny,
                        className: plainTextRescue === mode ? "active" : "",
                        onClick: () => act("plain_text_rescue", { value: mode }, `纯文本救援已切换为“${PLAIN_TEXT_RESCUE_LABELS[mode]}”。`),
                      }, PLAIN_TEXT_RESCUE_LABELS[mode])))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "入站自然化改写"), h("div", { className: "gp-row-desc" }, "只改本次重试副本中的最新用户文本，保护代码、URL 与路径；拦截后重试仅在静默拦截/空输出后触发，不写回会话。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "入站自然化改写" },
                      ["off", "on_retry", "on_blocked"].map((mode) => h("button", {
                        key: mode,
                        type: "button",
                        disabled: busyAny,
                        className: requestReframe === mode ? "active" : "",
                        onClick: () => act("request_reframe", { value: mode }, `入站自然化改写已切换为“${REQUEST_REFRAME_LABELS[mode]}”。`),
                      }, REQUEST_REFRAME_LABELS[mode])))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "重试历史策略"), h("div", { className: "gp-row-desc" }, "隔离旧拒答只从重试副本删去历史拒答；收窄上下文仅用于叙事/通用/美术并保留最近已接受的一轮。工程与工具历史不变。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "重试历史策略" },
                      ["keep", "quarantine_refusals", "narrow_on_retry"].map((mode) => h("button", {
                        key: mode,
                        type: "button",
                        disabled: busyAny,
                        className: historyPolicy === mode ? "active" : "",
                        onClick: () => act("history_policy", { value: mode }, `重试历史策略已切换为“${HISTORY_POLICY_LABELS[mode]}”。`),
                      }, HISTORY_POLICY_LABELS[mode])))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "首轮防外审路由策略"), h("div", { className: "gp-row-desc" }, "仅控制首轮是否映射到带前缀模型；重试、降档、纯文本救援与 429 切换永远只用原生模型。on_refusal 保留兼容但不再触发前缀映射。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "防外审路由策略" },
                      ["roleplay", "always", "on_refusal", "off"].map((mode) => h("button", {
                        key: mode,
                        type: "button",
                        disabled: busyAny,
                        className: antiAuditMode === mode ? "active" : "",
                        onClick: () => act("anti_audit_mode", { value: mode }, `防外审路由策略已切换为“${ANTI_AUDIT_LABELS[mode]}”。`),
                      }, ANTI_AUDIT_LABELS[mode])))),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "静默拦截 / 思考耗尽重试"), h("div", { className: "gp-row-desc" }, "独立于拒答重试：遇到 EMPTY_RESPONSE、空 stop、思考耗尽或幽灵工具收尾时，进入重试阶梯并视情况扩容输出预算；仍受最大重试次数限制。")),
                    h("label", { className: "gp-check" },
                      h("input", {
                        type: "checkbox",
                        checked: emptyRetry,
                        disabled: busyAny,
                        onChange: (event) => act(event.target.checked ? "empty_retry_on" : "empty_retry_off", {}, event.target.checked ? "静默拦截 / 思考耗尽重试已开启。" : "静默拦截 / 思考耗尽重试已关闭。"),
                      }),
                      emptyRetry ? "开启" : "关闭")),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "429 自动故障转移"), h("div", { className: "gp-row-desc" }, "独立于拒答重试：命中 HTTP 429 限流时记录冷却，并切换到未冷却的原生备用模型（剥离防外审前缀）；初始主目标仍由上方策略决定。")),
                    h("label", { className: "gp-check" },
                      h("input", {
                        type: "checkbox",
                        checked: rateLimitFailover,
                        disabled: busyAny,
                        onChange: (event) => act(event.target.checked ? "failover_on" : "failover_off", {}, event.target.checked ? "429 自动故障转移已开启。" : "429 自动故障转移已关闭。"),
                      }),
                      rateLimitFailover ? "开启" : "关闭")),
                  h("div", { className: "gp-row" },
                    h("div", { className: "gp-row-label" }, h("div", { className: "gp-row-title" }, "剧场宿主减噪"), h("div", { className: "gp-row-desc" }, "纯剧场回合精简编码/CUA 工具噪声与无关工具声明。")),
                    h("div", { className: "gp-segment compact", role: "group", "aria-label": "剧场宿主减噪" },
                      ["off", "on_retry", "always"].map((mode) => h("button", {
                        key: mode,
                        type: "button",
                        disabled: busyAny,
                        className: roleplayCleanContext === mode ? "active" : "",
                        onClick: () => act("clean_context", { value: mode }, `剧场宿主减噪已切换为“${CLEAN_CONTEXT_LABELS[mode]}”。`),
                      }, CLEAN_CONTEXT_LABELS[mode]))))),
                h(Card, { title: "运行时探针", description: "验证注入确实到达 Gemini，而不只是页面显示已应用。探针 30 分钟后过期。" },
                  data.probe?.active
                    ? h("div", { className: "gp-probe-box" },
                        h("div", { className: "gp-list-main" }, h("div", { className: "gp-probe-code gp-mono" }, `[${data.probe.nonce}]`), h("div", { className: "gp-list-sub" }, `有效至 ${fmtTime(data.probe.expiresAt)}`)),
                        h("button", { className: "gp-btn small", disabled: busyAny, onClick: () => act("probe_clear", {}, "探针已清除。") }, "清除"))
                    : h("p", { className: "gp-muted gp-small", style: { margin: "0 0 11px" } }, "还没有活动探针。生成后在 Gemini 会话发一条消息，检查回复末尾是否原样出现 nonce。"),
                  h("div", { className: "gp-actions", style: { justifyContent: "flex-start", marginTop: data.probe?.active ? "12px" : "0" } },
                    h("button", { className: "gp-btn", disabled: busyAny, onClick: () => act("probe_new", {}, "探针已生成") }, busy === "probe_new" ? "生成中…" : (data.probe?.active ? "重新生成探针" : "生成探针"))),
                  data.probe?.active ? h("p", { className: "gp-muted gp-small", style: { margin: "11px 0 0" } }, "看不到回显时，先确认本轮确实使用的 Gemini provider / model；DeepSeek 路由会被设计性排除。") : null)),

              h(Card, { title: "自检", description: `总状态：${OVERALL_LABELS[data.overall] || data.overall}。pending 表示等待完成，不等于故障；broken 才需要处理。` },
                h("div", { className: "gp-layer-list" },
                  visibleLayers.map((layer) => h("div", { key: layer.id, className: `gp-layer ${layer.state}` },
                    h("span", { className: "gp-dot" }),
                    h("div", { className: "gp-list-main" }, h("div", { className: "gp-layer-name" }, LAYER_LABELS[layer.id] || layer.id), h("div", { className: "gp-layer-detail" }, layer.detail)))))) ,

              h("div", { className: "gp-grid even" },
                h(Card, {
                  title: "快照",
                  description: `应用、回退、保存/重置提示词前自动快照（当前 ${data.backups?.count ?? 0} 个 · ${bytesText(data.backups?.bytes ?? 0)}）。`,
                  actions: [
                    h("select", {
                      key: "keep",
                      className: "gp-select",
                      value: String(pruneKeep),
                      disabled: busyAny,
                      "aria-label": "保留快照数量",
                      onChange: (event) => setPruneKeep(Number(event.target.value) || 10),
                    },
                    [5, 10, 20].map((n) => h("option", { key: n, value: String(n) }, `保留 ${n} 个`))),
                    h("button", {
                      key: "prune",
                      className: "gp-btn small",
                      disabled: busyAny || (data.backups?.count ?? 0) <= pruneKeep,
                      onClick: () => act("prune", { keep: pruneKeep }, "已清理旧快照。"),
                    }, busy === "prune" ? "清理中…" : "清理旧快照"),
                    h("button", {
                      key: "backup",
                      className: "gp-btn small",
                      disabled: busyAny,
                      onClick: () => act("backup", {}, "已创建手动快照。"),
                    }, busy === "backup" ? "备份中…" : "立即备份"),
                  ],
                },
                h("label", { className: "gp-check", style: { marginBottom: "9px" } },
                  h("input", { type: "checkbox", checked: restorePrompt, onChange: (event) => setRestorePrompt(event.target.checked) }),
                  "回滚时也恢复提示词（默认只恢复状态和探针）"),
                data.backups?.backups?.length
                  ? h("div", { className: "gp-list" }, data.backups.backups.map((item) => h("div", { key: item.id, className: "gp-list-row" },
                      h("div", { className: "gp-list-main" }, h("div", { className: "gp-list-title" }, item.reason || "manual"), h("div", { className: "gp-list-sub" }, `${fmtTime(item.createdAt)} · ${item.id}`)),
                      h("button", { className: "gp-btn small", disabled: busyAny, onClick: () => act("rollback", { id: item.id, withPrompt: restorePrompt }, restorePrompt ? "已回滚状态与提示词。" : "已回滚状态；当前提示词保留。") }, "恢复"))))
                  : h("p", { className: "gp-muted gp-small", style: { margin: 0 } }, "还没有快照。")),

                h(Card, { title: "最近动作", description: "只记录动作与元数据，不保存提示词正文。" },
                  data.audit?.length
                    ? h("div", { className: "gp-list" }, data.audit.slice().reverse().map((rawEntry, index) => {
                        const entry = rawEntry && typeof rawEntry === "object" ? rawEntry : { action: "malformed" };
                        const actionKey = typeof entry.action === "string" ? entry.action : safeText(entry.action);
                        return h("div", { key: `${entry.at || "na"}-${index}`, className: "gp-list-row" },
                          h("div", { className: "gp-list-main" }, h("div", { className: "gp-list-title" }, ACTION_LABELS[actionKey] || actionKey || "unknown"), h("div", { className: "gp-list-sub" }, formatAuditDetail(entry))));
                      }))
                    : h("p", { className: "gp-muted gp-small", style: { margin: 0 } }, "还没有动作记录。"))),

              h("div", { className: "gp-foot" },
                h("span", null, `Gemini Purge ${data.version || VERSION} · 仅 Gemini 路由`),
                h("span", { className: "gp-mono", "data-capabilities": caps.join(",") }, data.home)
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
