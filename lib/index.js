import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PACKAGE_NAME,
  SECTION_DEFS,
  VERSION,
  dataHome,
  normalizeConfig,
  overlayFor,
  recordAssembly,
  sectionText,
} from "./core.js";
import { installGeminiPurgeRoutes } from "./web.js";

export const name = PACKAGE_NAME;
export const inject = ["systemPrompt"];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
  // webServer is optional: headless and TUI profiles still get prompt injection.
  ctx.inject(["webServer"], (host) => {
    installGeminiPurgeRoutes(host, ROOT);
  });
}

const plugin = { name, version: VERSION, inject, apply };
export default plugin;
