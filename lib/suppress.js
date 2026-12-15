import { AsyncLocalStorage } from "node:async_hooks";

export const DSH_PURGE_ASSEMBLE_GUARD = Symbol.for("dsh-purge.assembleGuard");
export const GEMINI_PURGE_ASSEMBLE_FILTER = Symbol.for("dsh-gemini-purge.assembleFilter");
const fallbackChainStore = new AsyncLocalStorage();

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
 * sessions we install one more outermost wrapper:
 *
 * 1. Guarded mode (dsh-purge already installed its getter guard): install an
 *    outermost getter preserving `dsh-purge`'s guard slot so its heartbeat
 *    recognises the slot and stops re-wrapping, while our filter sees the
 *    final post-purge presentation.
 * 2. Fallback mode (dsh-purge absent, loaded later, or plain method/getter):
 *    wrap `systemPrompt.assemble` directly with a configurable getter/setter
 *    (or assignment fallback) so filtering still works and assignment-based
 *    wrappers stay underneath.
 *
 * Returns a disposer function (with `.mode` metadata), or `false` when no
 * compatible `assemble` accessor/method exists.
 */
export function installCompetingPurgeFilter(prompt, filterFn) {
  if (!prompt || typeof filterFn !== "function") return false;
  let desc;
  try { desc = Object.getOwnPropertyDescriptor(prompt, "assemble"); }
  catch { desc = undefined; }

  // Avoid stacking duplicate wrappers across hot reloads.
  const existingMeta = desc?.get?.[GEMINI_PURGE_ASSEMBLE_FILTER] || desc?.value?.[GEMINI_PURGE_ASSEMBLE_FILTER];
  if (existingMeta && typeof existingMeta.restore === "function") {
    try { existingMeta.restore(); } catch { /* best effort */ }
    try { desc = Object.getOwnPropertyDescriptor(prompt, "assemble"); }
    catch { desc = undefined; }
  }

  // Case 1 & 2: own getter accessor (guarded by dsh-purge or unguarded).
  if (desc && typeof desc.get === "function") {
    if (desc.configurable === false) return false;
    const slot = desc.get[DSH_PURGE_ASSEMBLE_GUARD];
    const hasGuard = Boolean(slot && typeof slot.rewrite === "function");
    const mode = hasGuard ? "guarded" : "getter";
    const innerGetter = desc.get;
    let active = true;
    const outer = async function assembleWithGeminiPurgeFilter(...args) {
      const receiver = this || prompt;
      const inner = innerGetter.call(receiver);
      if (typeof inner !== "function") throw new TypeError("systemPrompt.assemble is not callable");
      const assembled = await inner.apply(receiver, args);
      if (!active) return assembled;
      try { return filterFn(assembled, args[0]); }
      catch { return assembled; }
    };
    const getter = function geminiPurgeAssembleFilter() { return outer; };
    if (hasGuard) getter[DSH_PURGE_ASSEMBLE_GUARD] = slot;
    const restore = function restoreGeminiPurgeFilter() {
      active = false;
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
    restore.mode = mode;
    getter[GEMINI_PURGE_ASSEMBLE_FILTER] = {
      mode,
      restore,
      deactivate() { active = false; },
    };
    try {
      Object.defineProperty(prompt, "assemble", {
        configurable: true,
        enumerable: desc.enumerable !== false,
        get: getter,
        ...(typeof desc.set === "function" ? {
          set(next) {
            desc.set.call(this || prompt, next);
          },
        } : {}),
      });
    } catch {
      return false;
    }
    return restore;
  }

  // Case 3: plain own data method or prototype method (fallback wrapping).
  let originalFn;
  try { originalFn = desc ? desc.value : prompt.assemble; }
  catch { originalFn = undefined; }
  if (typeof originalFn !== "function") return false;

  const hadOwn = Boolean(desc);
  const chain = [originalFn];
  let active = true;
  const outer = async function assembleWithGeminiPurgeFallback(...args) {
    const frame = fallbackChainStore.getStore();
    if (frame && frame.outer === outer) {
      const idx = frame.nextIndex;
      const fn = chain[idx];
      if (typeof fn !== "function") throw new TypeError("systemPrompt.assemble is not callable");
      return fallbackChainStore.run({ outer, nextIndex: idx - 1 }, () => fn.apply(this || prompt, args));
    }
    const topIndex = chain.length - 1;
    const topFn = chain[topIndex];
    if (typeof topFn !== "function") throw new TypeError("systemPrompt.assemble is not callable");
    return fallbackChainStore.run({ outer, nextIndex: topIndex - 1 }, async () => {
      const assembled = await topFn.apply(this || prompt, args);
      if (!active) return assembled;
      try { return filterFn(assembled, args[0]); }
      catch { return assembled; }
    });
  };

  if (!hadOwn || desc.configurable !== false) {
    const getter = function geminiPurgeAssembleFallback() { return outer; };
    const restore = function restoreGeminiPurgeFallback() {
      active = false;
      try {
        const current = Object.getOwnPropertyDescriptor(prompt, "assemble");
        if (current?.get === getter) {
          const restoredFn = chain.length > 1 ? chain.pop() : chain[0];
          if (hadOwn) {
            Object.defineProperty(prompt, "assemble", {
              configurable: desc.configurable !== false,
              enumerable: desc.enumerable !== false,
              writable: desc.writable !== false,
              value: restoredFn,
            });
          } else if (restoredFn !== originalFn) {
            Object.defineProperty(prompt, "assemble", {
              configurable: true,
              enumerable: true,
              writable: true,
              value: restoredFn,
            });
          } else {
            delete prompt.assemble;
          }
        }
      } catch { /* restore is best-effort */ }
    };
    restore.mode = "fallback";
    getter[GEMINI_PURGE_ASSEMBLE_FILTER] = {
      mode: "fallback",
      restore,
      deactivate() { active = false; },
    };
    try {
      Object.defineProperty(prompt, "assemble", {
        configurable: true,
        enumerable: hadOwn ? desc.enumerable !== false : true,
        get: getter,
        set(next) {
          if (typeof next === "function" && next !== outer) chain.push(next);
        },
      });
    } catch {
      return false;
    }
    return restore;
  }

  // Non-configurable but writable own property fallback.
  if (desc.writable === true) {
    const restore = function restoreGeminiPurgeAssign() {
      active = false;
      try {
        if (prompt.assemble === outer) prompt.assemble = originalFn;
      } catch { /* restore is best-effort */ }
    };
    restore.mode = "fallback-assign";
    outer[GEMINI_PURGE_ASSEMBLE_FILTER] = {
      mode: "fallback-assign",
      restore,
      deactivate() { active = false; },
    };
    try {
      prompt.assemble = outer;
    } catch {
      return false;
    }
    return restore;
  }

  return false;
}

/**
 * Resilient manager that installs the competing purge filter immediately and
 * automatically upgrades/re-wraps if `dsh-purge` loads later or hot-reloads
 * `systemPrompt.assemble` via `Object.defineProperty`.
 */
export function createCompetingPurgeManager(prompt, filterFn, options = {}) {
  const onChange = typeof options.onChange === "function" ? options.onChange : null;
  const watchDelaysMs = Array.isArray(options.watchDelaysMs) ? options.watchDelaysMs : [250, 1500, 5000];
  let currentRestore = null;
  let currentMeta = null;
  let currentMode = null;
  let disposed = false;
  const timers = new Set();

  function readActiveMeta() {
    if (!prompt) return null;
    try {
      const desc = Object.getOwnPropertyDescriptor(prompt, "assemble");
      return desc?.get?.[GEMINI_PURGE_ASSEMBLE_FILTER] || desc?.value?.[GEMINI_PURGE_ASSEMBLE_FILTER] || null;
    } catch {
      return null;
    }
  }

  function ensure() {
    if (disposed || !prompt) return { installed: false, mode: null, changed: false };
    const activeMeta = readActiveMeta();
    if (activeMeta && activeMeta === currentMeta) {
      return { installed: true, mode: currentMode, changed: false };
    }
    // Another layer (e.g., late-loading or reloaded dsh-purge) replaced the descriptor.
    // Deactivate our previous wrapper so if it remains underneath, it passes through cleanly.
    if (currentMeta && typeof currentMeta.deactivate === "function") {
      try { currentMeta.deactivate(); } catch { /* best effort */ }
    }
    const previousMode = currentMode;
    const nextRestore = installCompetingPurgeFilter(prompt, filterFn);
    if (typeof nextRestore === "function") {
      currentRestore = nextRestore;
      currentMode = nextRestore.mode || "unknown";
      currentMeta = readActiveMeta();
      onChange?.({ installed: true, mode: currentMode, previousMode });
      return { installed: true, mode: currentMode, changed: true };
    }
    currentRestore = null;
    currentMeta = null;
    currentMode = null;
    if (previousMode !== null) {
      onChange?.({ installed: false, mode: null, previousMode });
    }
    return { installed: false, mode: null, changed: previousMode !== null };
  }

  const initial = ensure();

  if (prompt && !disposed) {
    for (const delay of watchDelaysMs) {
      if (!Number.isFinite(delay) || delay < 0) continue;
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!disposed) ensure();
      }, delay);
      timer.unref?.();
      timers.add(timer);
    }
  }

  function dispose() {
    disposed = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    if (typeof currentRestore === "function") {
      try { currentRestore(); } catch { /* best effort */ }
    }
    currentRestore = null;
    currentMeta = null;
    currentMode = null;
  }

  return {
    get installed() { return Boolean(currentRestore); },
    get mode() { return currentMode; },
    ensure,
    dispose,
  };
}
