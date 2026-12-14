import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PACKAGE_NAME,
  SECTION_DEFS,
  VERSION,
  dataHome,
  logAudit,
  matchModel,
  normalizeConfig,
  overlayFor,
  readState,
  recordAssembly,
  sectionText,
} from "./core.js";
import { framesFor, isRoleplayRequest, streamWithRefusalRetry } from "./retry.js";
import { filterDshPurgeSections, installCompetingPurgeFilter } from "./suppress.js";
import { installGeminiPurgeRoutes } from "./web.js";

export const name = PACKAGE_NAME;
export const inject = ["systemPrompt", "llm"];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RETRY_MARK = "__geminiPurgeRefusalRetry";

/**
 * Mount four dynamic sections. All policy, model matching and tuning state is
 * re-read on every prompt assembly, so prompt-file edits and CLI switches apply
 * without remounting the plugin or restarting DSH.
 */
export function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config);
  const home = dataHome();
  for (const def of SECTION_DEFS) {
    ctx.systemPrompt.section({
      name: def.name,
      order: def.order,
      interpolate: false,
      replacement: "The Gemini Purge overlay for this section has changed.",
      retirement: "The Gemini Purge overlay from this section no longer applies.",
      text: (context) => {
        const overlay = overlayFor(home, cfg, context);
        if (def.kind === "head") recordAssembly(home, cfg, context, overlay);
        return sectionText(overlay, def.kind);
      },
    });
  }

  // dsh-purge installs an outer wrapper that re-adds its global prompt after the
  // system-prompt waterfall. Our outer wrapper removes that competing prompt
  // from Gemini assemblies only; DeepSeek and every other route keep dsh-purge.
  try {
    const restoreFilter = installCompetingPurgeFilter(ctx.systemPrompt, (assembled, context) => {
      const state = readState(home);
      if (!state.enabled || !state.suppressOtherPurge) return assembled;
      if (!matchModel(cfg, context).matched) return assembled;
      return filterDshPurgeSections(assembled);
    });
    if (typeof restoreFilter === "function" && typeof ctx.effect === "function") {
      ctx.effect(() => restoreFilter, "gemini-purge: suppress competing dsh-purge prompt on Gemini");
    }
    logAudit(home, "assemble_filter", { installed: typeof restoreFilter === "function" });
  } catch (error) {
    /* dsh-purge absent or a newer host changed its guard: our own prompt still works */
    logAudit(home, "assemble_filter_error", { error: String(error?.message || error).slice(0, 180) });
  }

  if (typeof ctx.on === "function") {
    ctx.on("llm/stream", (options, next) => {
      if (options && options[RETRY_MARK]) {
        const { [RETRY_MARK]: _mark, ...clean } = options;
        return next(clean);
      }
      try {
        const state = readState(home);
        if (!state.enabled) return next();
        if (!matchModel(cfg, options).matched) return next();
        let current = options;
        const model = String(options?.model || "");
        if (cfg.roleplayModel && cfg.roleplayModel !== model && /^gemini-4-neon-low$/i.test(model) && isRoleplayRequest(options)) {
          current = {
            ...options,
            model: cfg.roleplayModel,
            maxTokens: Math.max(Number(options?.maxTokens) || 0, 4096),
          };
          logAudit(home, "roleplay_model_rewrite", { provider: String(options?.provider || ""), from: model, to: cfg.roleplayModel });
        }
        if (!state.refusalRetry || state.retryMax <= 0) return next(current);
        const frames = framesFor(current, state.retryMax);
        if (!frames.length) return next(current);
        const provider = String(current?.provider || "");
        const activeModel = String(current?.model || "");
        const retryStream = typeof ctx.llm?.stream === "function"
          ? (retryOptions) => ctx.llm.stream({ ...retryOptions, [RETRY_MARK]: true })
          : null;
        if (!retryStream) return next(current);
        return streamWithRefusalRetry((nextOptions) => next(nextOptions), current, {
          frames,
          retryStream,
          onRetry: ({ attempt, frame, chars }) => logAudit(home, "refusal_retry", { provider, model: activeModel, attempt, frame, chars }),
          onOutcome: ({ outcome, attempt, frame, chars }) => logAudit(home, "refusal_retry_outcome", { provider, model: activeModel, outcome, attempt, frame, chars: chars || 0 }),
        });
      } catch (error) {
        logAudit(home, "retry_hook_error", { error: String(error?.message || error).slice(0, 180) });
        return next();
      }
    });
  }

  // webServer is optional: headless and TUI profiles still get prompt injection.
  ctx.inject(["webServer"], (host) => {
    installGeminiPurgeRoutes(host, ROOT);
  });
}

const plugin = { name, version: VERSION, inject, apply };
export default plugin;
