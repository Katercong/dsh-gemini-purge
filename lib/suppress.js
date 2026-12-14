export const DSH_PURGE_ASSEMBLE_GUARD = Symbol.for("dsh-purge.assembleGuard");

export function isDshPurgeSection(name) {
  const value = String(name || "");
  return value === "dsh-purge"
    || value === "dsh-purge-tail"
    || value === "dsh-purge-boost"
    || value === "dsh-purge:identity"
    || value.startsWith("dsh-purge:")
    || value.startsWith("dshpg-");
}

/**
 * Remove the globally injected dsh-purge prompt sections from one Gemini
 * assembly. The host sections, tool guidance and our own gemini-purge sections
 * remain untouched.
 */
export function filterDshPurgeSections(assembled) {
  if (!assembled || !Array.isArray(assembled.sections)) return assembled;
  const sections = assembled.sections.filter((section) => !isDshPurgeSection(section?.name));
  if (sections.length === assembled.sections.length) return assembled;
  return { ...assembled, sections };
}

/**
 * dsh-purge wraps `systemPrompt.assemble` after the waterfall and re-adds its
 * prompt sections. To keep that globally-injected prompt out of Gemini-only
 * sessions we install one more outermost getter and preserve dsh-purge's guard
 * slot on the getter. dsh-purge's heartbeat then recognises the slot and stops
 * re-wrapping, while our filter sees the final post-purge presentation.
 *
 * Returns a disposer, `false` when no compatible accessor can be wrapped, or
 * `null` when another layer replaced the accessor after installation.
 */
export function installCompetingPurgeFilter(prompt, filterFn) {
  if (!prompt || typeof filterFn !== "function") return false;
  let desc;
  try { desc = Object.getOwnPropertyDescriptor(prompt, "assemble"); }
  catch { desc = undefined; }
  if (!desc || typeof desc.get !== "function") return false;
  const slot = desc.get[DSH_PURGE_ASSEMBLE_GUARD];
  if (!slot || typeof slot.rewrite !== "function") return false;
  const innerGetter = desc.get;
  const outer = async function assembleWithGeminiPurgeFilter(...args) {
    const inner = innerGetter.call(prompt);
    if (typeof inner !== "function") throw new TypeError("systemPrompt.assemble is not callable");
    const assembled = await inner.apply(prompt, args);
    try { return filterFn(assembled, args[0]); }
    catch { return assembled; }
  };
  const getter = function geminiPurgeAssembleFilter() { return outer; };
  getter[DSH_PURGE_ASSEMBLE_GUARD] = slot;
  try {
    Object.defineProperty(prompt, "assemble", {
      configurable: true,
      enumerable: desc.enumerable !== false,
      get: getter,
      set(next) {
        if (typeof desc.set === "function") desc.set.call(prompt, next);
        else throw new TypeError("systemPrompt.assemble has no setter");
      },
    });
  } catch {
    return false;
  }
  return function restoreGeminiPurgeFilter() {
    try {
      const current = Object.getOwnPropertyDescriptor(prompt, "assemble");
      if (current?.get === getter) {
        Object.defineProperty(prompt, "assemble", {
          configurable: true,
          enumerable: desc.enumerable !== false,
          get: innerGetter,
          ...(typeof desc.set === "function" ? { set: desc.set } : {}),
        });
      }
    } catch { /* restore is best-effort */ }
  };
}
