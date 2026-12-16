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
  isPureRoleplayTurn,
  isRateLimitError,
  isRoleplayRequest,
  observeStream,
  streamWithRefusalRetry,
} from "./retry.js";
import {
  createModelCooldownTracker,
  planCandidateModels,
} from "./routing.js";
import {
  createCompetingPurgeManager,
  filterDshPurgeSections,
  sanitizeStreamRequest,
} from "./suppress.js";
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
  const msg = signal?.reason !== undefined ? summarizeError(signal.reason) : "The operation was aborted";
  return Object.assign(new Error(msg), { name: "AbortError" });
}

/**
 * Mount four dynamic sections plus three-layer competing-purge isolation,
 * anti-audit routing, 429 cooldown failover, and DSH 0.3 stream retry.
 */
export function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config);
  const home = dataHome();
  const assemblyCache = new WeakMap();
  const bypassedRequests = new WeakSet();
  const cooldowns = createModelCooldownTracker();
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

  // Layer A: global system-prompt/assemble waterfall filter. Runs across every
  // preset-isolated Cordis scope BEFORE DSH closes over renderedSections in
  // assembled.systemUpdates().
  if (cfg.enabled && typeof ctx.on === "function") {
    const waterfallFilter = async (...args) => {
      const [assembly, context] = args;
      const next = args.length >= 3 ? args[args.length - 1] : null;
      const assembled = typeof next === "function" ? await next() : assembly;
      if (!cfg.enabled || !assembled || !Array.isArray(assembled.sections)) return assembled;
      const state = readState(home);
      if (!state.enabled || !state.suppressOtherPurge) return assembled;
      if (!matchModel(cfg, context).matched) return assembled;
      const cached = context && typeof context === "object" ? assemblyCache.get(context) : null;
      const preserveSections = cached?.overlay?.active
        ? SECTION_DEFS.map((def) => ({
            name: def.name,
            order: def.order,
            interpolate: false,
            text: sectionText(cached.overlay, def.kind),
          })).filter((s) => s.text)
        : [];
      return filterDshPurgeSections(assembled, { preserveSections });
    };
    try {
      ctx.on("system-prompt/assemble", waterfallFilter, { global: true });
    } catch {
      try { ctx.on("system-prompt/assemble", waterfallFilter); } catch { /* best effort */ }
    }
  }

  // Layer B: outermost assemble wrapper (also wraps assembled.systemUpdates)
  // so anything re-added by dsh-purge's post-waterfall guard or __dshPurgeHungPrompt
  // is stripped from Gemini assemblies while DeepSeek keeps dsh-purge untouched.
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
        const preserveSections = useCached && cached?.overlay?.active
          ? SECTION_DEFS.map((def) => ({
              name: def.name,
              order: def.order,
              interpolate: false,
              text: sectionText(cached.overlay, def.kind),
            })).filter((s) => s.text)
          : [];
        return filterDshPurgeSections(assembled, { preserveSections });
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
      logAudit(home, "assemble_filter_error", { error: summarizeError(error) });
    }
  }

  if (typeof ctx.on === "function") {
    ctx.on("llm/stream", (options, next) => {
      // WeakSet bypass for re-entrant calls dispatched through ctx.llm.stream().
      if (options && bypassedRequests.has(options)) {
        bypassedRequests.delete(options);
        return next();
      }
      // Legacy marker bypass compatibility.
      if (options && options[RETRY_MARK]) {
        const { [RETRY_MARK]: _mark, ...clean } = options;
        return next.length > 0 ? next(clean) : next();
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
            const provider = String(current?.provider || "");
            const originalModel = String(current?.model || "");
            const roleplay = isRoleplayRequest(current);
            const pureRoleplay = roleplay && isPureRoleplayTurn(current);

            // Layer C: final wire sanitization of system messages (catches old
            // sessions & preset-isolated scopes without mutating session logs).
            const shouldCleanAlways = state.roleplayCleanContext === "always" && pureRoleplay;
            if (state.suppressOtherPurge || shouldCleanAlways) {
              const sanitized = sanitizeStreamRequest(current, {
                stripDshPurge: state.suppressOtherPurge !== false,
                stripUnrestrictedPersona: state.suppressOtherPurge !== false,
                cleanRoleplayHostNoise: shouldCleanAlways,
              });
              if (sanitized.changed) {
                current = sanitized.options;
                logAudit(home, "stream_sanitize", {
                  provider,
                  model: originalModel,
                  strippedBlocks: sanitized.strippedBlocks,
                  strippedChars: sanitized.strippedChars,
                  ...(sanitized.strippedTools ? { strippedTools: sanitized.strippedTools } : {}),
                });
              }
            }

            // Anti-audit model routing + 429 cooldown avoidance.
            const plan = planCandidateModels({
              provider,
              model: originalModel,
              roleplay,
              state,
              cfg,
              cooldowns,
            });
            if (plan.rewritten && plan.primary) {
              current = {
                ...current,
                model: plan.primary,
              };
              if (plan.shiftedFromCooldown) {
                logAudit(home, "rate_limit_failover", {
                  provider,
                  from: originalModel,
                  to: plan.primary,
                  reason: "cooldown_skip",
                });
              } else {
                logAudit(home, "roleplay_model_rewrite", {
                  provider,
                  from: originalModel,
                  to: plan.primary,
                  mode: state.antiAuditMode,
                });
              }
            }

            // Output budget floor for Gemini thinking models.
            const minMaxTokens = effectiveMinMaxTokens(state, rawState, cfg);
            const currentMaxTokens = Number(current?.maxTokens);
            if (minMaxTokens > 0 && (!Number.isFinite(currentMaxTokens) || currentMaxTokens <= 0 || currentMaxTokens < minMaxTokens)) {
              current = {
                ...current,
                maxTokens: minMaxTokens,
              };
            }

            const activeModel = String(current?.model || "");
            let llmService = ctx.llm;
            if (!llmService || typeof llmService.stream !== "function") {
              try { llmService = ctx.reflect?.get?.("llm", false) || null; } catch { llmService = null; }
            }
            const dispatchViaLlm = typeof llmService?.stream === "function"
              ? (reqOptions) => {
                  const copy = { ...reqOptions };
                  bypassedRequests.add(copy);
                  return llmService.stream(copy);
                }
              : null;

            const primaryModified = current !== options;
            // In real DSH 0.3 Cordis waterfall, `next` takes 0 args and closes
            // over the original `options`, silently dropping modifications.
            // Re-enter `ctx.llm.stream` whenever we modified `current` and
            // `next` is a zero-arg Cordis thunk.
            const dispatchPrimary = (reqOptions) => {
              if (reqOptions === options) return next.length > 0 ? next(reqOptions) : next();
              if (dispatchViaLlm && next.length === 0) return dispatchViaLlm(reqOptions);
              return next(reqOptions);
            };

            const retryEnabled = state.refusalRetry && state.retryMax > 0;
            const frames = retryEnabled ? framesFor(current, state.retryMax) : [];
            const maxContinuations = Number.isInteger(state.maxContinuations) ? state.maxContinuations : 2;
            const needsWrapper = Boolean(
              dispatchViaLlm && state.refusalRetry && (
                frames.length > 0
                || state.rateLimitFailover
                || maxContinuations > 0
              ),
            );

            prepared = {
              current,
              provider,
              activeModel,
              state,
              plan,
              primaryModified,
              dispatchPrimary,
              retryStream: dispatchViaLlm,
              frames,
              maxContinuations,
              needsWrapper,
            };
          }
        }
      } catch (error) {
        logAudit(home, "retry_hook_error", { error: summarizeError(error) });
        return next();
      }
      if (passthrough) return next();

      const {
        current,
        provider,
        activeModel,
        state,
        plan,
        dispatchPrimary,
        retryStream,
        frames,
        maxContinuations,
        needsWrapper,
      } = prepared;
      const signal = current?.abortSignal || current?.signal || null;

      const recordOutcome = (event) => {
        if (!event) return;
        const modelName = event.model || activeModel;
        if (event.outcome === "empty_thinking_exhausted" || event.outcome === "empty_output") {
          logAudit(home, "empty_output", {
            provider,
            model: modelName,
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
          if (event.rateLimited) {
            cooldowns.markRateLimited(provider, modelName, { status: event.status, message: event.error });
          }
          logAudit(home, "stream_error", {
            provider,
            model: modelName,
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
            model: modelName,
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
          model: modelName,
          outcome: event.outcome,
          attempt: event.attempt,
          ...(event.failovers ? { failovers: event.failovers } : {}),
          frame: event.frame,
          ...(event.phase ? { phase: event.phase } : {}),
          chars: event.chars || 0,
          ...(event.status ? { status: event.status } : {}),
          ...(event.rateLimited ? { rateLimited: true } : {}),
          ...(event.error ? { error: event.error } : {}),
        });
      };

      if (!needsWrapper) {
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
          result = dispatchPrimary(current);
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

      return streamWithRefusalRetry(dispatchPrimary, current, {
        frames,
        retryStream,
        signal,
        emptyRetry: state.emptyRetry !== false && frames.length > 0,
        rateLimitFailover: state.rateLimitFailover !== false,
        maxContinuations,
        allowCleanContext: state.roleplayCleanContext !== "off",
        stripDshPurge: state.suppressOtherPurge !== false,
        antiAuditPrefix: cfg.antiAuditPrefix,
        escalationModels: plan.escalationModels,
        failoverModels: plan.failoverModels,
        cooldowns,
        onContinue: ({ count, reason, model, chars, finishReason, maxTokens }) => logAudit(home, "mid_stream_continue", {
          provider,
          model: model || activeModel,
          count,
          reason: reason || "truncated",
          chars: chars || 0,
          ...(finishReason ? { finishReason } : {}),
          ...(maxTokens ? { maxTokens } : {}),
        }),
        onRetry: ({ reason, attempt, frame, chars, fromModel, toModel, maxTokens, finishReason }) => logAudit(home, "refusal_retry", {
          provider,
          model: toModel || activeModel,
          ...(fromModel && toModel && fromModel !== toModel ? { from: fromModel, to: toModel } : {}),
          reason: reason || "refusal",
          attempt,
          frame,
          chars: chars || 0,
          ...(maxTokens ? { maxTokens } : {}),
          ...(finishReason ? { finishReason } : {}),
        }),
        onFailover: ({ fromModel, toModel, attempt, status, error }) => logAudit(home, "rate_limit_failover", {
          provider,
          from: fromModel,
          to: toModel,
          attempt,
          status: status || 429,
          error: error || "",
        }),
        onOutcome: recordOutcome,
      });
    });
  }

  // webServer is optional: headless and TUI profiles still get prompt injection.
  ctx.inject(["webServer"], (host) => {
    installGeminiPurgeRoutes(host, ROOT, cfg, { cooldowns });
  });
}

const plugin = { name, version: VERSION, inject, apply };
export default plugin;
