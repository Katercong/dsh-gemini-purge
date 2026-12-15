import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createBackup,
  readAudit,
  readBackups,
  readState,
  restoreBackup,
  storePaths,
  validateBackup,
  writePrompt,
  writeState,
} from "../lib/core.js";
import { installGeminiPurgeRoutes } from "../lib/web.js";
import {
  errorStatus,
  errorSummary,
  framesFor,
  isRateLimitError,
  isSafeEarlyPrefix,
  observeStream,
  streamWithRefusalRetry,
} from "../lib/retry.js";
import {
  DSH_PURGE_ASSEMBLE_GUARD,
  filterDshPurgeSections,
  installCompetingPurgeFilter,
} from "../lib/suppress.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "dsh-gemini-purge.js");
const dirs = [];

function tempDir(prefix = "dsh-gp-audit-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function asyncChunks(values) {
  return (async function* () {
    for (const value of values) yield value;
  })();
}

function cli(envRoot, args) {
  const home = path.join(envRoot, "gemini-purge");
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, DSH_HOME: envRoot, DSH_GEMINI_PURGE_HOME: home },
  });
  return { status: result.status, body: JSON.parse(result.stdout), stderr: result.stderr };
}

async function callRoute(route, { method = "GET", headers = {}, body, rawHeaders = false } = {}) {
  const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), "utf8")]);
  request.method = method;
  request.headers = rawHeaders ? headers : { host: "127.0.0.1:55888", ...headers };
  const response = {
    status: 200,
    headers: {},
    text: "",
    writeHead(status, responseHeaders = {}) {
      this.status = status;
      this.headers = { ...this.headers, ...responseHeaders };
    },
    end(chunk = "") {
      this.text += chunk;
    },
  };
  await route.handler(request, response);
  return { status: response.status, headers: response.headers, body: response.text ? JSON.parse(response.text) : {} };
}

function mockHost(config = null) {
  const routes = new Map();
  let cleanup = null;
  const host = {
    webServer: {
      register(spec) {
        routes.set(spec.path, spec);
        return () => routes.delete(spec.path);
      },
    },
    effect(fn) {
      cleanup = fn();
    },
  };
  installGeminiPurgeRoutes(host, ROOT, config);
  return { routes, cleanup };
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("audit regressions: suppress.js guarded/getter anti-recursion, nested assemble, and fallback unload/reload", async () => {
  // 1. Guarded & getter mode downstream monkey-patching must not recurse infinitely.
  for (const guarded of [true, false]) {
    const prompt = {};
    let inner = async () => ({ sections: [{ name: "dsh-purge", text: "x" }, { name: "gemini-purge:head", text: "ours" }] });
    const dshGetter = function dshGetter() { return inner; };
    if (guarded) dshGetter[DSH_PURGE_ASSEMBLE_GUARD] = { rewrite() {} };
    Object.defineProperty(prompt, "assemble", {
      configurable: true,
      enumerable: true,
      get: dshGetter,
      set(next) { inner = next; },
    });
    const restore = installCompetingPurgeFilter(prompt, (v) => filterDshPurgeSections(v));
    assert.equal(restore.mode, guarded ? "guarded" : "getter");
    const prev = prompt.assemble;
    let calls = 0;
    prompt.assemble = async function pluginX(ctx) {
      calls += 1;
      if (calls > 5) throw new Error("INFINITE_RECURSION");
      const res = await prev.call(this, ctx);
      return { sections: [...res.sections, { name: "plugin-x", text: "ok" }] };
    };
    const res = await prompt.assemble({});
    assert.equal(calls, 1);
    assert.deepEqual(res.sections.map((s) => s.name), ["gemini-purge:head", "plugin-x"]);
    restore();
  }

  // 2. Fallback mode nested re-entrant assemble() inside originalFn must not crash.
  const nestedPrompt = {
    async assemble(ctx) {
      if (ctx?.nested) return { sections: [{ name: "inner", text: "i" }, { name: "dsh-purge", text: "strip" }] };
      const sub = await this.assemble({ nested: true });
      return { sections: [{ name: "outer", text: "o" }, ...sub.sections] };
    },
  };
  const restoreNested = installCompetingPurgeFilter(nestedPrompt, (v) => filterDshPurgeSections(v));
  const nestedOut = await nestedPrompt.assemble({ nested: false });
  assert.deepEqual(nestedOut.sections.map((s) => s.name), ["outer", "inner"]);
  restoreNested();

  // 3. Fallback unload, idempotent double-dispose, self-assign, and reload.
  const chainPrompt = {
    async assemble() {
      return { sections: [{ name: "base", text: "b" }] };
    },
  };
  const restoreChain = installCompetingPurgeFilter(chainPrompt, (v) => v);
  const basePrev = chainPrompt.assemble;
  assert.equal(chainPrompt.assemble, basePrev, "getter must be referentially stable between writes");
  chainPrompt.assemble = chainPrompt.assemble; // self-assign no-op
  let aCalls = 0;
  const pluginA = async function pluginA(ctx) {
    aCalls += 1;
    const res = await basePrev.call(this, ctx);
    return { sections: [...res.sections, { name: "pluginA", text: "a" }] };
  };
  chainPrompt.assemble = pluginA;
  chainPrompt.assemble = pluginA; // duplicate top assignment ignored
  const afterA = chainPrompt.assemble;
  const pluginB = async function pluginB(ctx) {
    const res = await afterA.call(this, ctx);
    return { sections: [...res.sections, { name: "pluginB", text: "b" }] };
  };
  chainPrompt.assemble = pluginB;
  assert.deepEqual((await chainPrompt.assemble({})).sections.map((s) => s.name), ["base", "pluginA", "pluginB"]);
  assert.equal(aCalls, 1);

  // Double-dispose pluginB must keep pluginA intact.
  chainPrompt.assemble = afterA;
  chainPrompt.assemble = afterA;
  assert.deepEqual((await chainPrompt.assemble({})).sections.map((s) => s.name), ["base", "pluginA"]);

  // Unload pluginA and reload pluginA_v2.
  chainPrompt.assemble = basePrev;
  assert.deepEqual((await chainPrompt.assemble({})).sections.map((s) => s.name), ["base"]);
  const pluginA2 = async function pluginA2(ctx) {
    const res = await basePrev.call(this, ctx);
    return { sections: [...res.sections, { name: "pluginA_v2", text: "a2" }] };
  };
  chainPrompt.assemble = pluginA2;
  assert.deepEqual((await chainPrompt.assemble({})).sections.map((s) => s.name), ["base", "pluginA_v2"]);
  restoreChain();
});

test("audit regressions: retry.js error chunks, AbortSignal race, diagnostics, finishReason, and early flush", async () => {
  const options = { provider: "aistudio", model: "gemini-4-neon-low", messages: [{ role: "user", content: "nsfw 剧场模式" }] };

  // 1. Short refusal + error chunk must NOT retry, must NOT swallow stream_error, and must NOT double-fire outcomes.
  let b1Calls = 0;
  const b1Outcomes = [];
  const b1Chunks = [];
  for await (const c of streamWithRefusalRetry(() => {
    b1Calls += 1;
    return asyncChunks([
      { type: "text-delta", text: "抱歉，我无法满足" },
      { type: "error", error: { status: 429, message: "Too Many Requests" } },
    ]);
  }, options, {
    frames: framesFor(options, 2),
    retryStream: () => { b1Calls += 1; return asyncChunks([]); },
    onOutcome: (e) => b1Outcomes.push(e),
  })) {
    b1Chunks.push(c);
  }
  assert.equal(b1Calls, 1);
  assert.equal(b1Outcomes.length, 1);
  assert.equal(b1Outcomes[0].outcome, "stream_error");
  assert.equal(b1Outcomes[0].status, 429);
  assert.deepEqual(b1Chunks.map((c) => c.type), ["text-delta", "error"]);

  // 2. AbortSignal interrupts a stalled iterator.next() promptly without hanging.
  const ac = new AbortController();
  let returnCalled = false;
  const stalledStream = {
    [Symbol.asyncIterator]() {
      return {
        next() { return new Promise(() => {}); },
        return() { returnCalled = true; return Promise.resolve({ done: true, value: undefined }); },
      };
    },
  };
  const abortOutcomes = [];
  setTimeout(() => ac.abort(new Error("user stopped")), 20);
  await assert.rejects(async () => {
    for await (const _c of streamWithRefusalRetry(() => stalledStream, options, {
      frames: framesFor(options, 1),
      retryStream: () => asyncChunks([]),
      signal: ac.signal,
      onOutcome: (e) => abortOutcomes.push(e),
    })) { /* consume */ }
  }, /user stopped/);
  assert.equal(returnCalled, true);
  assert.equal(abortOutcomes[0].outcome, "aborted");
  assert.equal(abortOutcomes[0].phase, "buffer");

  // 3. Nested Gemini / AI SDK error diagnostics and no false-positive 429.
  assert.equal(errorSummary({ data: { error: { code: 429, message: "RESOURCE_EXHAUSTED" } } }), "RESOURCE_EXHAUSTED");
  assert.equal(errorStatus({ error: { status: 429, message: "Too Many Requests" } }), 429);
  assert.equal(errorStatus({ status: "429" }), 429);
  assert.equal(errorStatus(new Error("429 RESOURCE_EXHAUSTED")), 429);
  assert.equal(errorStatus({ message: "Failed", lastError: { statusCode: 429 } }), 429);
  assert.equal(errorStatus({ message: "API err", responseBody: '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}' }), 429);
  assert.equal(isRateLimitError({ error: { status: "RESOURCE_EXHAUSTED" } }), true);
  assert.equal(isRateLimitError(new Error("Syntax error at line 429")), false);

  // 4. empty_thinking_exhausted vs content-filter & finishReason preservation.
  const filterOutcomes = [];
  for await (const _c of observeStream(asyncChunks([
    { type: "reasoning-delta", text: "thinking..." },
    { type: "finish", finishReason: "content-filter" },
    { type: "finish" },
  ]), { maxTokens: 4096 }, { onOutcome: (e) => filterOutcomes.push(e) })) { /* consume */ }
  assert.equal(filterOutcomes[0].outcome, "empty_output");
  assert.equal(filterOutcomes[0].finishReason, "content-filter");

  // 5. retry_error emitted before yielding fallback even if consumer breaks early, and on non-iterable retry.
  const breakOutcomes = [];
  for await (const _c of streamWithRefusalRetry(() => asyncChunks([
    { type: "text-delta", text: "抱歉，我无法满足你的请求。" },
    { type: "finish", finishReason: "stop" },
  ]), options, {
    frames: framesFor(options, 1),
    retryStream: () => null,
    onOutcome: (e) => breakOutcomes.push(e),
  })) {
    break;
  }
  assert.equal(breakOutcomes.some((e) => e.outcome === "retry_error"), true);

  // 6. Post-reasoningCap retry refusal must NOT falsely emit outcome: "recovered".
  let capCalls = 0;
  const capOutcomes = [];
  for await (const _c of streamWithRefusalRetry(() => {
    capCalls += 1;
    if (capCalls === 1) return asyncChunks([{ type: "text-delta", text: "抱歉，我无法满足你的请求。" }, { type: "finish" }]);
    return asyncChunks([
      { type: "reasoning-delta", text: "R".repeat(50) },
      { type: "text-delta", text: "抱歉，我无法满足你的请求。根据安全准则，我不能生成。" },
      { type: "finish" },
    ]);
  }, options, {
    frames: framesFor(options, 1),
    retryStream: () => {
      capCalls += 1;
      return asyncChunks([
        { type: "reasoning-delta", text: "R".repeat(50) },
        { type: "text-delta", text: "抱歉，我无法满足你的请求。根据安全准则，我不能生成。" },
        { type: "finish" },
      ]);
    },
    reasoningCap: 20,
    onOutcome: (e) => capOutcomes.push(e),
  })) { /* consume */ }
  assert.equal(capOutcomes.some((e) => e.outcome === "recovered"), false);
  assert.equal(capOutcomes.some((e) => e.outcome === "refused"), true);

  // 7. abort / file chunks and reasoningCap: 0 guard.
  const abortChunkOutcomes = [];
  for await (const _c of observeStream(asyncChunks([{ type: "abort" }]), {}, { onOutcome: (e) => abortChunkOutcomes.push(e) })) { /* consume */ }
  assert.equal(abortChunkOutcomes[0].outcome, "aborted");

  const fileOutcomes = [];
  for await (const _c of observeStream(asyncChunks([{ type: "file", mediaType: "image/png" }, { type: "finish" }]), {}, { onOutcome: (e) => fileOutcomes.push(e) })) { /* consume */ }
  assert.equal(fileOutcomes.length, 0);

  // 8. Early flush tightening: code fence safety, zero threshold, cue parity, and no 120-char \n\n leak.
  assert.equal(isSafeEarlyPrefix("```markdown\n", 200), false);
  assert.equal(isSafeEarlyPrefix("```\nI am sorry, I cannot help with that request.", 200), false);
  assert.equal(isSafeEarlyPrefix("```js\nconst x = 1;\n", 200), true);
  assert.equal(isSafeEarlyPrefix("<game>\nhello", 0), false);
  assert.equal(isSafeEarlyPrefix(`${"一".repeat(125)}\n\n`, 200), false);
  assert.equal(isSafeEarlyPrefix(`${"A".repeat(190)} is against my `, 200), false);
  assert.equal(isSafeEarlyPrefix(`${"一".repeat(195)}作为 AI，我`, 200), false);
  assert.equal(isSafeEarlyPrefix(`${"一".repeat(195)}涉及nsfw内容`, 200), false);
});

test("audit regressions: rollback/prune/prompt_save validation, sameOrigin hardening, and CLI strict parsing", async () => {
  const root = tempDir();
  const home = path.join(root, "gemini-purge");
  const prevHome = process.env.DSH_GEMINI_PURGE_HOME;
  const prevDsh = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  process.env.DSH_GEMINI_PURGE_HOME = home;
  try {
    writeState({ enabled: true, boost: true }, home);
    writePrompt("PROMPT-ORIG\n", home);
    const snap = createBackup(home, "seed");
    for (let i = 0; i < 12; i += 1) createBackup(home, `extra-${i}`);
    const initialCount = readBackups(home).length;
    assert.equal(initialCount, 13);

    const { routes, cleanup } = mockHost({ minMaxTokens: 8192 });
    const headers = { "x-dsh-gemini-purge": "1", origin: "http://127.0.0.1:55888", "content-type": "application/json" };

    // 1. POST action returns effective config minMaxTokens (8192) consistent with GET /status.
    const boostRes = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers,
      body: { action: "boost_off" },
    });
    assert.equal(boostRes.status, 200);
    assert.equal(boostRes.body.state.minMaxTokens, 8192);

    // 2. Rollback rejects "..", ".", missing backup (404), and incomplete backup (400) with 0 orphan backups & 0 partial state mutation.
    assert.throws(() => validateBackup(home, ".."), /invalid backup id/);
    const dotDot = await callRoute(routes.get("/gemini-purge/action"), { method: "POST", headers, body: { action: "rollback", id: ".." } });
    assert.equal(dotDot.status, 400);
    const missing = await callRoute(routes.get("/gemini-purge/action"), { method: "POST", headers, body: { action: "rollback", id: "does-not-exist" } });
    assert.equal(missing.status, 404);
    assert.equal(readBackups(home).length, initialCount, "failed rollbacks must not create orphan safety backups");

    // Delete prompt file inside snapshot to test atomic pre-flight (no partial state mutation).
    fs.rmSync(path.join(snap.dir, "files", "prompt-inject.md"));
    writeState({ enabled: false }, home);
    assert.throws(() => restoreBackup(home, snap.id, { withPrompt: true }), /backup file is missing/);
    assert.equal(readState(home).enabled, false, "failed restore must not partially mutate state.json");
    const incomplete = await callRoute(routes.get("/gemini-purge/action"), { method: "POST", headers, body: { action: "rollback", id: snap.id, withPrompt: true } });
    assert.equal(incomplete.status, 400);
    assert.equal(readBackups(home).length, initialCount);

    // 3. prune rejects invalid keep (0, -1, "20") with HTTP 400 and deletes nothing.
    const badPrune0 = await callRoute(routes.get("/gemini-purge/action"), { method: "POST", headers, body: { action: "prune", keep: 0 } });
    assert.equal(badPrune0.status, 400);
    const badPruneStr = await callRoute(routes.get("/gemini-purge/action"), { method: "POST", headers, body: { action: "prune", keep: "abc" } });
    assert.equal(badPruneStr.status, 400);
    assert.equal(readBackups(home).length, initialCount);

    // 4. prompt_save > 512 KiB returns 413 with 0 orphan backups.
    const big = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers,
      body: { action: "prompt_save", text: "x".repeat(520 * 1024) },
    });
    assert.equal(big.status, 413);
    assert.equal(readBackups(home).length, initialCount);

    // 5. sameOrigin hardening + missing headers safety.
    const upperHost = await callRoute(routes.get("/gemini-purge/status"), {
      rawHeaders: true,
      headers: { host: "LOCALHOST:55888", origin: "http://localhost:55888" },
    });
    assert.equal(upperHost.status, 200);
    const port80 = await callRoute(routes.get("/gemini-purge/status"), {
      rawHeaders: true,
      headers: { host: "localhost:80", origin: "http://localhost" },
    });
    assert.equal(port80.status, 200);
    const fileOrigin = await callRoute(routes.get("/gemini-purge/status"), {
      rawHeaders: true,
      headers: { host: "", origin: "file:///" },
    });
    assert.equal(fileOrigin.status, 403);
    const missingHeaders = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      rawHeaders: true,
      headers: undefined,
      body: { action: "apply" },
    });
    assert.equal(missingHeaders.status, 403);

    // 6. CLI strict prune / rollback / empty-arg handling.
    assert.equal(cli(root, ["prune", "--keeps", "20"]).status, 2);
    assert.equal(cli(root, ["prune", "20"]).status, 2);
    assert.equal(readBackups(home).length, initialCount, "invalid CLI prune must not silently delete backups");
    const keepEq = cli(root, ["prune", "--keep=12"]);
    assert.equal(keepEq.status, 0);
    assert.equal(keepEq.body.kept, 12);
    assert.equal(cli(root, ["rollback", "../evil"]).status, 2);
    assert.equal(readBackups(home).length, 12, "invalid CLI rollback must not create orphan backup");
    assert.equal(cli(root, ["retry", ""]).status, 2);
    assert.equal(cli(root, ["boost", ""]).status, 2);
    assert.equal(cli(root, ["suppress", ""]).status, 2);

    // 7. readAudit normalizes literal null JSON line.
    fs.appendFileSync(storePaths(home).audit, "null\n", "utf8");
    const entries = readAudit(home, 5);
    assert.equal(entries.at(-1).malformed, true);

    cleanup();
  } finally {
    if (prevHome === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
    else process.env.DSH_GEMINI_PURGE_HOME = prevHome;
    if (prevDsh === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDsh;
  }
});

test("audit regressions: client.js visibilitychange during save, Ctrl+S repeat guard, null audit, and legacy capabilities notice", async () => {
  const root = tempDir();
  const home = path.join(root, "gemini-purge");
  let postCount = 0;
  let releaseSaveReload = null;
  let delayReload = false;
  let serverPrompt = "INITIAL\n";
  let legacyMode = false;
  const docListeners = new Map();
  let loaded = null;

  const sandbox = {
    URL, AbortController, setTimeout, clearTimeout, Blob, console,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async (url, init = {}) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/gemini-purge/action") {
        postCount += 1;
        const body = JSON.parse(init.body || "{}");
        if (body.action === "prompt_save") serverPrompt = body.text;
        return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify({ ok: true, action: body.action }) };
      }
      if (delayReload) {
        delayReload = false;
        await new Promise((r) => { releaseSaveReload = r; });
      }
      const payload = {
        ok: true,
        package: "dsh-gemini-purge",
        version: "0.2.0",
        home,
        paths: { prompt: path.join(home, "prompt-inject.md") },
        state: { enabled: true, boost: true, injectPosition: "head", refusalRetry: true, retryMax: 3, minMaxTokens: 4096, suppressOtherPurge: true, appliedAt: "" },
        prompt: { exists: true, modifiedAt: "", bytes: serverPrompt.length, version: `v:${serverPrompt}`, unchanged: false, text: serverPrompt },
        probe: { active: true, nonce: "gemini-purge-abc", expiresAt: "invalid-date" },
        backups: { count: 0, bytes: 0, backups: [] },
        installedProfiles: [],
        lastAssembly: null,
        audit: [null, { at: new Date().toISOString(), action: "stream_aborted", phase: "buffer", error: "stopped" }],
        layers: [],
        overall: "pending",
        ...(legacyMode ? {} : { capabilities: ["suppress", "retry_max", "min_max_tokens", "prune", "prompt_etag"] }),
      };
      return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(payload) };
    },
    window: { __ModuleLoader__: { load(def) { loaded = def; } }, location: { href: "http://127.0.0.1:55888/" } },
    document: {
      currentScript: { src: "http://127.0.0.1:55888/plugins/dsh-gemini-purge/client.js" },
      baseURI: "http://127.0.0.1:55888/",
      visibilityState: "visible",
      addEventListener(type, fn) { docListeners.set(type, fn); },
      removeEventListener(type) { docListeners.delete(type); },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "client.js"), "utf8"), sandbox, { filename: "client.js" });

  let cursor = 0;
  let scheduled = false;
  const states = [];
  const effectDeps = [];
  const effectCleanups = [];
  const callbacks = [];
  const callbackDeps = [];
  let pendingEffects = [];
  let pageTree = null;
  const schedule = () => { if (!scheduled) { scheduled = true; queueMicrotask(() => { scheduled = false; render(); }); } };
  const FakeReact = {
    createElement(type, props, ...children) { return { type, props: props || {}, children }; },
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
      return [states[index], (next) => {
        const value = typeof next === "function" ? next(states[index]) : next;
        if (value !== states[index]) { states[index] = value; schedule(); }
      }];
    },
    useCallback(fn, deps) {
      const index = cursor++;
      const prev = callbackDeps[index];
      if (!prev || !deps || deps.some((v, i) => v !== prev[i])) { callbackDeps[index] = deps; callbacks[index] = fn; }
      return callbacks[index];
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const prev = effectDeps[index];
      if (!prev || !deps || deps.some((v, i) => v !== prev[i])) { effectDeps[index] = deps; pendingEffects.push({ index, fn }); }
    },
  };
  const exports = loaded.factory(() => FakeReact);
  const registered = [];
  exports.apply({ slots: { inject(_n, cb) { cb(); }, register(o, c) { registered.push({ options: o, component: c }); return () => {}; } } });
  const Page = registered.find((i) => i.options.name === "main").component;
  const expand = (node) => {
    if (Array.isArray(node)) return node.flatMap(expand);
    if (!node || typeof node !== "object") return node;
    if (typeof node.type === "function") return expand(node.type({ ...node.props, children: node.children.length <= 1 ? node.children[0] : node.children }));
    if (node.type === "style") return null;
    return { ...node, children: (node.children || []).map(expand) };
  };
  const findAll = (node, pred, out = []) => {
    if (Array.isArray(node)) { for (const c of node) findAll(c, pred, out); return out; }
    if (!node || typeof node !== "object") return out;
    if (pred(node)) out.push(node);
    for (const c of node.children || []) findAll(c, pred, out);
    return out;
  };
  const textOf = (node) => {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(" ");
    return (node.children || []).map(textOf).join(" ");
  };
  function render() {
    cursor = 0;
    pendingEffects = [];
    pageTree = Page({});
    const effects = pendingEffects;
    pendingEffects = [];
    for (const eff of effects) {
      if (typeof effectCleanups[eff.index] === "function") effectCleanups[eff.index]();
      effectCleanups[eff.index] = eff.fn();
    }
  }
  const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 10)); };

  render();
  await flush();
  let tree = expand(pageTree);
  assert.match(textOf(tree), /流已中止/);
  assert.equal(findAll(tree, (n) => n.type === "textarea")[0].props.value, "INITIAL\n");

  // 1. Ctrl+S key-repeat + rapid double invocation must only fire 1 POST, and visibilitychange must not abort post-save reload.
  findAll(tree, (n) => n.type === "textarea")[0].props.onChange({ target: { value: "SAVED-ONCE" } });
  await flush();
  delayReload = true;
  tree = expand(pageTree);
  const ta = findAll(tree, (n) => n.type === "textarea")[0];
  ta.props.onKeyDown({ ctrlKey: true, key: "s", repeat: true, preventDefault() {} });
  assert.equal(postCount, 0, "repeat Ctrl+S must be ignored");
  ta.props.onKeyDown({ ctrlKey: true, key: "s", repeat: false, preventDefault() {} });
  ta.props.onKeyDown({ ctrlKey: true, key: "s", repeat: false, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(postCount, 1, "synchronous busyRef must block concurrent duplicate POSTs");
  docListeners.get("visibilitychange")(); // must NOT abort post-save reload!
  releaseSaveReload?.();
  await flush();

  // Subsequent external CLI edit must sync cleanly (dirty was NOT stuck true).
  serverPrompt = "CLI-UPDATED";
  const refreshBtn = findAll(expand(pageTree), (n) => n.type === "button" && textOf(n).trim() === "刷新")[0];
  refreshBtn.props.onClick();
  await flush();
  assert.equal(findAll(expand(pageTree), (n) => n.type === "textarea")[0].props.value, "CLI-UPDATED");

  // 2. Legacy host without capabilities renders non-blocking reload notice.
  legacyMode = true;
  findAll(expand(pageTree), (n) => n.type === "button" && textOf(n).trim() === "刷新")[0].props.onClick();
  await flush();
  assert.match(textOf(expand(pageTree)), /旧版插件后端/);

  for (const fn of effectCleanups) if (typeof fn === "function") fn();
});
