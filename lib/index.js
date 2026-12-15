import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PACKAGE_NAME,
  SECTION_DEFS,
  VERSION,
  dataHome,
  effectiveMinMaxTokens,
  getStoreGeneration,
  logAudit,
  matchModel,
  matchesRoleplaySource,
  normalizeConfig,
  normalizeState,
  overlayFor,
  probeText,
  readProbe,
  readPrompt,
  readRawState,
  readState,
  recordAssembly,
  sectionText,
} from "./core.js";
import * as retryMod from "./retry.js";
import {
  errorStatus,
  framesFor,
  isAbortError,
  isRateLimitError,
  isRoleplayRequest,
  observeStream,
  streamWithRefusalRetry,
} from "./retry.js";
import { createCompetingPurgeManager, filterDshPurgeSections } from "./suppress.js";
import { installGeminiPurgeRoutes } from "./web.js";

export const name = PACKAGE_NAME;
export const inject = ["systemPrompt", "llm"];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RETRY_MARK = "__geminiPurgeRefusalRetry";

function summarizeError(error) {
  if (typeof retryMod.errorSummary === "function") {
    return retryMod.errorSummary(error);
  }
  const candidate =
    error?.message
    || error?.error?.message
    || error?.data?.error?.message
    || error?.cause?.message;
  if (candidate) return String(candidate).slice(0, 180);
  if (error && typeof error === "object") {
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}") return json.slice(0, 180);
    } catch { /* fallback */ }
  }
  return String(error || "unknown error").slice(0, 180);
}

function abortErrorOf(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  return Object.assign(new Error(String(signal?.reason || "The operation was aborted")), { name: "AbortError" });
}

/**
 * Mount four dynamic sections. Policy, model matching and tuning state stay
 * live without remounting or restarting DSH, while per-context and stat-based
 * caching avoids redundant synchronous disk reads across the four sections.
 */
export function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config);
  const home = dataHome();
  const assemblyCache = new WeakMap();
  let purgeManager = null;

  function resolveAssemblyOverlay(context, kind) {
    const gen = getStoreGeneration();
    const cacheable = Boolean(context && typeof context === "object");
    if (cacheable && kind !== "head") {
      const cached = assemblyCache.get(context);
      if (cached && cached.gen === gen && !cached.seen.has(kind)) {
        const overlay = cached.overlay;
        if (overlay.active) {
          const tailNeedsPrompt = overlay.state.injectPosition === "tail" || overlay.state.injectPosition === "both";
          if (kind === "tail" && tailNeedsPrompt && !overlay.promptLoaded) {
            overlay.base = readPrompt(home).trim();
            overlay.promptBytes = Buffer.byteLength(overlay.base, "utf8");
            overlay.promptLoaded = true;
          } else if (kind === "probe" && !overlay.probeLoaded) {
            const probe = readProbe(home);
            overlay.probe = probe ? probeText(probe) : "";
            overlay.hasProbe = Boolean(probe);
            overlay.probeLoaded = true;
            cached.gen = getStoreGeneration();
          }
        }
        cached.seen.add(kind);
        return overlay;
      }
    }
    const needPrompt = kind === "head";
    const needProbe = kind === "head" || kind === "probe";
    const overlay = overlayFor(home, cfg, context, Date.now(), {
      skipPrompt: !needPrompt,
      skipProbe: !needProbe,
    });
    if (
      overlay.active &&
      kind === "tail" &&
      !overlay.promptLoaded &&
      (overlay.state.injectPosition === "tail" || overlay.state.injectPosition === "both")
    ) {
      overlay.base = readPrompt(home).trim();
      overlay.promptBytes = Buffer.byteLength(overlay.base, "utf8");
      overlay.promptLoaded = true;
    }
    if (cacheable) {
      assemblyCache.set(context, { gen: getStoreGeneration(), overlay, seen: new Set([kind]) });
    }
    return overlay;
  }

  for (const def of SECTION_DEFS) {
    ctx.systemPrompt.section({
      name: def.name,
      order: def.order,
      interpolate: false,
      replacement: "The Gemini Purge overlay for this section has changed.",
      retirement: "The Gemini Purge overlay from this section no longer applies.",
      text: (context) => {
        const overlay = resolveAssemblyOverlay(context, def.kind);
        if (def.kind === "head") {
          if (overlay.active && overlay.state.suppressOtherPurge) {
            try { purgeManager?.ensure(); } catch { /* best effort */ }
          }
          recordAssembly(home, cfg, context, overlay);
        }
        return sectionText(overlay, def.kind);
      },
    });
  }

  // dsh-purge installs an outer wrapper that re-adds its global prompt after the
  // system-prompt waterfall. Our outer wrapper removes that competing prompt
  // from Gemini assemblies only; DeepSeek and every other route keep dsh-purge.
  if (cfg.enabled) {
    try {
      let initialLogged = false;
      purgeManager = createCompetingPurgeManager(ctx.systemPrompt, (assembled, context) => {
        if (!cfg.enabled) return assembled;
        const cacheable = Boolean(context && typeof context === "object");
        const cached = cacheable ? assemblyCache.get(context) : null;
        const useCached = Boolean(cached && !cached.seen.has("filter") && cached.gen === getStoreGeneration());
        if (cacheable && cached) {
          cached.seen.add("filter");
          assemblyCache.delete(context);
        }
        const state = useCached ? cached.overlay.state : readState(home);
        if (!state.enabled || !state.suppressOtherPurge) return assembled;
        const matched = useCached ? cached.overlay.match.matched : matchModel(cfg, context).matched;
        if (!matched) return assembled;
        return filterDshPurgeSections(assembled);
      }, {
        onChange({ installed, mode, previousMode }) {
          if (!initialLogged) return;
          const upgraded = installed === true && mode !== previousMode;
          logAudit(home, "assemble_filter", {
            installed,
            mode,
            ...(previousMode ? { previousMode } : {}),
            ...(upgraded ? { upgraded: true } : {}),
          });
        },
      });
      initialLogged = true;
      if (typeof ctx.effect === "function") {
        ctx.effect(() => () => purgeManager?.dispose(), "gemini-purge: suppress competing dsh-purge prompt on Gemini");
      }
      logAudit(home, "assemble_filter", { installed: purgeManager.installed, ...(purgeManager.mode ? { mode: purgeManager.mode } : {}) });
    } catch (error) {
      /* dsh-purge absent or a newer host changed its guard: our own prompt still works */
      logAudit(home, "assemble_filter_error", { error: summarizeError(error) });
    }
  }

  if (typeof ctx.on === "function") {
    ctx.on("llm/stream", (options, next) => {
      if (options && options[RETRY_MARK]) {
        const { [RETRY_MARK]: _mark, ...clean } = options;
        return next(clean);
      }
      if (!cfg.enabled) return next();
      let prepared = null;
      let passthrough = false;
      try {
        if (!matchModel(cfg, options).matched) {
          passthrough = true;
        } else {
          const rawState = readRawState(home);
          const state = normalizeState(rawState);
          if (!state.enabled) {
            passthrough = true;
          } else {
            let current = options;
            const model = String(options?.model || "");
            if (cfg.roleplayModel && cfg.roleplayModel !== model && matchesRoleplaySource(cfg, model) && isRoleplayRequest(options)) {
              current = {
                ...current,
                model: cfg.roleplayModel,
              };
              logAudit(home, "roleplay_model_rewrite", { provider: String(options?.provider || ""), from: model, to: cfg.roleplayModel });
            }
            const minMaxTokens = effectiveMinMaxTokens(state, rawState, cfg);
            const currentMaxTokens = Number(current?.maxTokens);
            if (minMaxTokens > 0 && (!Number.isFinite(currentMaxTokens) || currentMaxTokens <= 0 || currentMaxTokens < minMaxTokens)) {
              current = {
                ...current,
                maxTokens: minMaxTokens,
              };
            }
            const provider = String(current?.provider || "");
            const activeModel = String(current?.model || "");
            const retryStream = typeof ctx.llm?.stream === "function"
              ? (retryOptions) => ctx.llm.stream({ ...retryOptions, [RETRY_MARK]: true })
              : null;
            const frames = state.refusalRetry && state.retryMax > 0 ? framesFor(current, state.retryMax) : [];
            prepared = { current, provider, activeModel, retryStream, frames };
          }
        }
      } catch (error) {
        logAudit(home, "retry_hook_error", { error: summarizeError(error) });
        return next();
      }
      if (passthrough) return next();

      const { current, provider, activeModel, retryStream, frames } = prepared;
      const signal = current?.abortSignal || current?.signal || null;
      const recordOutcome = (event) => {
        if (!event) return;
        if (event.outcome === "empty_thinking_exhausted" || event.outcome === "empty_output") {
          logAudit(home, "empty_output", {
            provider,
            model: activeModel,
            attempt: Number.isInteger(event.attempt) ? event.attempt : 0,
            frame: event.frame || "",
            phase: event.phase || "",
            thinkingExhausted: event.outcome === "empty_thinking_exhausted",
            reasoningChars: event.reasoningChars || 0,
            finishReason: event.finishReason || "",
            maxTokens: event.maxTokens || 0,
          });
          return;
        }
        if (event.outcome === "stream_error") {
          logAudit(home, "stream_error", {
            provider,
            model: activeModel,
            attempt: Number.isInteger(event.attempt) ? event.attempt : 0,
            frame: event.frame || "",
            phase: event.phase || "",
            status: event.status || 0,
            rateLimited: Boolean(event.rateLimited),
            error: event.error || "",
          });
          return;
        }
        if (event.outcome === "aborted") {
          logAudit(home, "stream_aborted", {
            provider,
            model: activeModel,
            attempt: Number.isInteger(event.attempt) ? event.attempt : 0,
            frame: event.frame || "",
            phase: event.phase || "",
            chars: event.chars || 0,
            error: event.error || "",
          });
          return;
        }
        logAudit(home, "refusal_retry_outcome", {
          provider,
          model: activeModel,
          outcome: event.outcome,
          attempt: event.attempt,
          frame: event.frame,
          ...(event.phase ? { phase: event.phase } : {}),
          chars: event.chars || 0,
          ...(event.status ? { status: event.status } : {}),
          ...(event.rateLimited ? { rateLimited: true } : {}),
          ...(event.error ? { error: event.error } : {}),
        });
      };

      if (!frames.length || !retryStream) {
        if (signal?.aborted) {
          const abortErr = abortErrorOf(signal);
          recordOutcome({
            outcome: "aborted",
            attempt: 0,
            frame: "primary",
            phase: "start",
            chars: 0,
            error: summarizeError(abortErr),
          });
          throw abortErr;
        }
        let result;
        try {
          result = next(current);
        } catch (error) {
          recordOutcome({
            outcome: isAbortError(error, signal) ? "aborted" : "stream_error",
            attempt: 0,
            frame: "primary",
            phase: "start",
            chars: 0,
            status: errorStatus(error),
            rateLimited: isRateLimitError(error),
            error: summarizeError(error),
          });
          throw error;
        }
        if (result && typeof result[Symbol.asyncIterator] === "function") {
          return observeStream(result, current, {
            signal,
            onOutcome: recordOutcome,
          });
        }
        return result;
      }
      return streamWithRefusalRetry((nextOptions) => next(nextOptions), current, {
        frames,
        retryStream,
        signal,
        onRetry: ({ attempt, frame, chars }) => logAudit(home, "refusal_retry", { provider, model: activeModel, attempt, frame, chars }),
        onOutcome: recordOutcome,
      });
    });
  }

  // webServer is optional: headless and TUI profiles still get prompt injection.
  ctx.inject(["webServer"], (host) => {
    installGeminiPurgeRoutes(host, ROOT, cfg);
  });
}

const plugin = { name, version: VERSION, inject, apply };
export default plugin;
