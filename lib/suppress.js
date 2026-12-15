import { AsyncLocalStorage } from "node:async_hooks";

export const DSH_PURGE_ASSEMBLE_GUARD = Symbol.for("dsh-purge.assembleGuard");
export const GEMINI_PURGE_ASSEMBLE_FILTER = Symbol.for("dsh-gemini-purge.assembleFilter");
const GEMINI_DELEGATOR_TOKEN = Symbol("dsh-gemini-purge.delegatorToken");
const GEMINI_DELEGATOR_DEPTH = Symbol("dsh-gemini-purge.delegatorDepth");
const fallbackChainStore = new AsyncLocalStorage();

function createDelegatorChain(prompt, baseCall, filterFn, isActive) {
  const chain = [null];
  const delegators = [];
  const token = Symbol("assembleChain");

  function invokeAt(receiver, index, args) {
    const target = index === 0 ? baseCall : chain[index];
    if (typeof target !== "function") {
      throw new TypeError("systemPrompt.assemble is not callable");
    }
    return fallbackChainStore.run({ token, nextIndex: index - 1 }, () => target.apply(receiver, args));
  }

  function delegatorFor(depth) {
    if (delegators[depth]) return delegators[depth];
    const fn = async function assembleWithGeminiPurgeChain(...args) {
      const receiver = this || prompt;
      const frame = fallbackChainStore.getStore();
      if (frame && frame.token === token && frame.nextIndex >= 0) {
        const idx = Math.min(depth, frame.nextIndex);
        return invokeAt(receiver, idx, args);
      }
      const topIndex = Math.min(depth, chain.length - 1);
      const assembled = await invokeAt(receiver, topIndex, args);
      if (!isActive()) return assembled;
      try { return filterFn(assembled, args[0]); }
      catch { return assembled; }
    };
    fn[GEMINI_DELEGATOR_TOKEN] = token;
    fn[GEMINI_DELEGATOR_DEPTH] = depth;
    delegators[depth] = fn;
    return fn;
  }

  return {
    chain,
    getTop() { return delegatorFor(chain.length - 1); },
    setNext(next, originalFn = null) {
      if (typeof next !== "function") return;
      if (next[GEMINI_DELEGATOR_TOKEN] === token && Number.isInteger(next[GEMINI_DELEGATOR_DEPTH])) {
        const targetDepth = Math.max(0, Math.min(next[GEMINI_DELEGATOR_DEPTH], chain.length - 1));
        chain.length = targetDepth + 1;
        return;
      }
      if (originalFn && next === originalFn) {
        chain.length = 1;
        return;
      }
      if (chain.length > 1 && chain[chain.length - 1] === next) return;
      chain.push(next);
    },
  };
}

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
    const baseCall = function callInnerAssemble(...args) {
      const receiver = this || prompt;
      const inner = innerGetter.call(receiver);
      if (typeof inner !== "function") throw new TypeError("systemPrompt.assemble is not callable");
      return inner.apply(receiver, args);
    };
    const delegatorChain = createDelegatorChain(prompt, baseCall, filterFn, () => active);
    const getter = function geminiPurgeAssembleFilter() { return delegatorChain.getTop(); };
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
            delegatorChain.setNext(next);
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
  let active = true;

  if (!hadOwn || desc.configurable !== false) {
    const delegatorChain = createDelegatorChain(prompt, originalFn, filterFn, () => active);
    const getter = function geminiPurgeAssembleFallback() { return delegatorChain.getTop(); };
    const restore = function restoreGeminiPurgeFallback() {
      active = false;
      try {
        const current = Object.getOwnPropertyDescriptor(prompt, "assemble");
        if (current?.get === getter) {
          const restoredFn = delegatorChain.chain.length > 1
            ? delegatorChain.chain.pop()
            : originalFn;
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
          delegatorChain.setNext(next, originalFn);
        },
      });
    } catch {
      return false;
    }
    return restore;
  }

  // Non-configurable but writable own property fallback.
  if (desc.writable === true) {
    const outer = async function assembleWithGeminiPurgeAssign(...args) {
      const assembled = await originalFn.apply(this || prompt, args);
      if (!active) return assembled;
      try { return filterFn(assembled, args[0]); }
      catch { return assembled; }
    };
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

  ensure();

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
