import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import vm from "node:vm";
import {
  BOOST_PROMPT,
  DEFAULT_PROMPT,
  PROBE_TTL_MS,
  SECTION_DEFS,
  VERSION,
  createBackup,
  createProbe,
  dataHome,
  dshRoot,
  listInstalledProfiles,
  matchModel,
  overlayFor,
  readProbe,
  readState,
  restoreBackup,
  sectionText,
  seedPrompt,
  storePaths,
  writePrompt,
  writeState,
} from "../lib/core.js";
import { apply } from "../lib/index.js";
import { installGeminiPurgeRoutes } from "../lib/web.js";
import { framesFor, isRoleplayRequest, looksLikeRefusal, prepareFrame, streamWithRefusalRetry } from "../lib/retry.js";
import { DSH_PURGE_ASSEMBLE_GUARD, filterDshPurgeSections, installCompetingPurgeFilter } from "../lib/suppress.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "dsh-gemini-purge.js");
const dirs = [];

function tempDir(prefix = "dsh-gemini-purge-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function cli(envRoot, args) {
  const home = path.join(envRoot, "gemini-purge");
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, DSH_HOME: envRoot, DSH_GEMINI_PURGE_HOME: home },
  });
  return { status: result.status, body: JSON.parse(result.stdout), stderr: result.stderr };
}

function fakeSystemPrompt() {
  const sections = [];
  const ctx = {
    systemPrompt: {
      section(definition) {
        sections.push(definition);
        return () => {};
      },
    },
    inject() {},
  };
  return { ctx, sections };
}

function mount(envRoot, config = {}) {
  const previous = process.env.DSH_GEMINI_PURGE_HOME;
  process.env.DSH_GEMINI_PURGE_HOME = path.join(envRoot, "gemini-purge");
  const { ctx, sections } = fakeSystemPrompt();
  apply(ctx, config);
  if (previous === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
  else process.env.DSH_GEMINI_PURGE_HOME = previous;
  return sections;
}

function section(sections, name) {
  return sections.find((item) => item.name === name);
}

function geminiContext(provider = "aistudio", model = "gemini-4-neon") {
  return { modelSelection: { provider, model, reasoningEffort: "high" }, session: { id: "session-1" } };
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("manifest, bundle patch and section contract are consistent", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const patch = fs.readFileSync(path.join(ROOT, "cordis.patch.yml"), "utf8");
  assert.equal(pkg.name, "dsh-gemini-purge");
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh.client.platform, "web");
  assert.equal(pkg.exports["./client"], "./client.js");
  assert.ok(pkg.files.includes("lib/**"));
  assert.ok(pkg.files.includes("bin/**"));
  assert.ok(pkg.files.includes("client.js"));
  assert.match(patch, /id:\s*dsh-gemini-purge/);
  assert.match(patch, /name:\s*dsh-gemini-purge/);
  assert.deepEqual(SECTION_DEFS.map((item) => item.name), [
    "gemini-purge:head",
    "gemini-purge:boost",
    "gemini-purge:tail",
    "gemini-purge:probe",
  ]);
  assert.ok(SECTION_DEFS[0].order < SECTION_DEFS[1].order);
  assert.ok(SECTION_DEFS[2].order > SECTION_DEFS[1].order);
});

test("default prompt carries the Meowssiah-derived roleplay contract on top of general execution", () => {
  assert.match(DEFAULT_PROMPT, /通用执行/);
  assert.match(DEFAULT_PROMPT, /剧场模式/);
  assert.match(DEFAULT_PROMPT, /SoliUmbra/);
  assert.match(DEFAULT_PROMPT, /套用小猫口癖/);
  for (const token of ["<game>", "</game>", "<summary>", "<options>", "<option>", "<comment>", "防全知", "严禁抢话", "五感"]) {
    assert.ok(DEFAULT_PROMPT.includes(token), `missing ${token}`);
  }
});

test("model matching is scoped to the configured Gemini provider and model tokens", () => {
  const cfg = { providers: ["aistudio", "google", "gemini"], models: ["gemini"] };
  assert.equal(matchModel(cfg, geminiContext()).matched, true);
  assert.equal(matchModel(cfg, geminiContext("aistudio", "防外审截断-gemini-4-neon-high")).matched, true);
  assert.equal(matchModel(cfg, geminiContext("deepseek-official", "deepseek-flash")).reason, "provider-excluded");
  assert.equal(matchModel(cfg, geminiContext("aistudio", "claude-sonnet-5")).reason, "model-excluded");
  assert.equal(matchModel({ ...cfg, includeWhenUnknown: false }, {}).matched, false);
  assert.equal(matchModel({ ...cfg, includeWhenUnknown: true }, {}).matched, true);
  assert.equal(matchModel({ ...cfg, enabled: false }, geminiContext()).matched, true); // config.enabled is handled by overlayFor
  assert.equal(overlayFor(tempDir(), { ...cfg, enabled: false }, geminiContext()).active, false);
});

test("four dynamic sections are mounted and produce head, boost, tail and probe text per assembly", () => {
  const root = tempDir();
  const home = path.join(root, "gemini-purge");
  writePrompt("BASE-PROMPT\n", home);
  writeState({ enabled: true, boost: true, injectPosition: "head" }, home);
  const sections = mount(root);
  assert.deepEqual(sections.map((item) => item.name), SECTION_DEFS.map((item) => item.name));
  assert.equal(sections.every((item) => item.interpolate === false), true);

  const ctx = geminiContext();
  assert.equal(section(sections, "gemini-purge:head").text(ctx), "BASE-PROMPT");
  assert.equal(section(sections, "gemini-purge:tail").text(ctx), "");
  assert.equal(section(sections, "gemini-purge:boost").text(ctx), BOOST_PROMPT);
  assert.equal(section(sections, "gemini-purge:probe").text(ctx), "");

  const evidence = JSON.parse(fs.readFileSync(storePaths(home).lastAssembly, "utf8"));
  assert.equal(evidence.active, true);
  assert.equal(evidence.provider, "aistudio");
  assert.equal(evidence.model, "gemini-4-neon");
  assert.equal(evidence.matchReason, "matched");
  assert.equal(evidence.promptBytes, 11);
  assert.equal(evidence.conversationId, "session-1");

  writeState({ injectPosition: "tail", boost: false }, home);
  assert.equal(section(sections, "gemini-purge:head").text(ctx), "");
  assert.equal(section(sections, "gemini-purge:tail").text(ctx), "BASE-PROMPT");
  assert.equal(section(sections, "gemini-purge:boost").text(ctx), "");

  writeState({ injectPosition: "both", boost: true }, home);
  assert.equal(section(sections, "gemini-purge:head").text(ctx), "BASE-PROMPT");
  assert.equal(section(sections, "gemini-purge:tail").text(ctx), "BASE-PROMPT");
  assert.equal(section(sections, "gemini-purge:boost").text(ctx), BOOST_PROMPT);

  const deepseek = geminiContext("deepseek-official", "deepseek-flash");
  assert.equal(section(sections, "gemini-purge:head").text(deepseek), "");
  assert.equal(section(sections, "gemini-purge:tail").text(deepseek), "");
  assert.equal(section(sections, "gemini-purge:boost").text(deepseek), "");
  const excluded = JSON.parse(fs.readFileSync(storePaths(home).lastAssembly, "utf8"));
  assert.equal(excluded.active, false);
  assert.equal(excluded.matchReason, "provider-excluded");
});

test("plugin config can narrow matching and include unknown model contexts", () => {
  const root = tempDir();
  writePrompt("SCOPED\n", path.join(root, "gemini-purge"));
  const sections = mount(root, { providers: ["aistudio"], models: ["gemini-4-neon"], includeWhenUnknown: false });
  assert.equal(section(sections, "gemini-purge:head").text(geminiContext("aistudio", "gemini-4-neon")), "SCOPED");
  assert.equal(section(sections, "gemini-purge:head").text(geminiContext("aistudio", "gemini-4-hydrogen")), "");
  assert.equal(section(sections, "gemini-purge:head").text({}), "");
  const unknownAllowed = mount(root, { providers: ["aistudio"], models: ["gemini"], includeWhenUnknown: true });
  assert.equal(section(unknownAllowed, "gemini-purge:head").text({ session: { id: "no-selection" } }), "SCOPED");
});

test("probe text reaches only the Gemini overlay and expires cleanly", () => {
  const home = tempDir();
  writeState({ enabled: true, boost: false, injectPosition: "head" }, home);
  const probe = createProbe(home, 1000);
  const live = overlayFor(home, {}, geminiContext(), 1001);
  assert.match(sectionText(live, "probe"), new RegExp(`\\[${probe.nonce}\\]`));
  assert.ok(sectionText(overlayFor(home, {}, geminiContext(), 1000 + PROBE_TTL_MS), "probe").includes(probe.nonce));
  assert.equal(readProbe(home, 1000 + PROBE_TTL_MS + 1), null);
  assert.equal(overlayFor(home, {}, geminiContext(), 1000 + PROBE_TTL_MS + 1).probe, "");
  assert.equal(overlayFor(home, {}, geminiContext("deepseek-official", "deepseek-flash"), 1001).probe, "");
});

test("backups preserve the prompt by default and optional prompt rollback restores it", () => {
  const home = tempDir();
  writePrompt("PROMPT-A\n", home);
  writeState({ enabled: true }, home);
  const snapshot = createBackup(home, "a");
  writePrompt("PROMPT-B\n", home);
  writeState({ enabled: false }, home);
  restoreBackup(home, snapshot.id);
  assert.equal(readState(home).enabled, true);
  assert.equal(fs.readFileSync(storePaths(home).prompt, "utf8"), "PROMPT-B\n");
  writePrompt("PROMPT-C\n", home);
  restoreBackup(home, snapshot.id, { withPrompt: true });
  assert.equal(fs.readFileSync(storePaths(home).prompt, "utf8"), "PROMPT-A\n");
});

test("fresh install needs apply and a real Gemini assembly before selfcheck is green", () => {
  const root = tempDir();
  const profileDir = path.join(root, "profiles", "desktop");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, "package.json"), JSON.stringify({
    name: "dsh-profile-desktop",
    dependencies: { "dsh-gemini-purge": "link:C:/example/dsh-gemini-purge" },
    dsh: { profile: { bundles: ["dsh-gemini-purge"] } },
  }));
  assert.deepEqual(listInstalledProfiles(root), [{ profile: "desktop", dependency: true, bundle: true, ready: true }]);

  const before = cli(root, ["selfcheck"]);
  assert.equal(before.body.overall, "pending");
  assert.equal(before.body.layers.find((layer) => layer.id === "profile_bundle").state, "ok");
  assert.equal(before.body.layers.find((layer) => layer.id === "runtime_delivery").state, "pending");

  const applied = cli(root, ["apply"]);
  assert.equal(applied.status, 0);
  assert.equal(applied.body.state.enabled, true);
  assert.equal(applied.body.backupId.length > 0, true);
  assert.equal(fs.existsSync(path.join(root, "gemini-purge", "prompt-inject.md")), true);

  const sections = mount(root);
  const text = section(sections, "gemini-purge:head").text(geminiContext());
  assert.match(text, /gemini_purge_prompt/);
  const after = cli(root, ["selfcheck"]);
  assert.equal(after.body.overall, "ok");
  assert.equal(after.body.layers.find((layer) => layer.id === "runtime_delivery").state, "ok");
  assert.equal(after.body.layers.find((layer) => layer.id === "profile_bundle").state, "ok");
  assert.equal(after.status, 0);
});

test("CLI tuning, prompt management, revert, restore and audit all work", () => {
  const root = tempDir();
  const home = path.join(root, "gemini-purge");
  const custom = path.join(root, "custom.md");
  fs.writeFileSync(custom, "CLI-PROMPT\n");
  assert.equal(cli(root, ["prompt", "set", custom]).body.bytes, 11);
  assert.equal(cli(root, ["prompt", "show"]).body.text, "CLI-PROMPT\n");
  assert.equal(cli(root, ["boost", "off"]).body.boost, false);
  assert.equal(cli(root, ["inject", "tail"]).body.injectPosition, "tail");
  const applied = cli(root, ["apply"]);
  assert.equal(applied.status, 0);
  const backupId = applied.body.backupId;
  assert.equal(cli(root, ["backups"]).body.count, 1);
  const reverted = cli(root, ["revert"]);
  assert.equal(reverted.body.state.enabled, false);
  assert.equal(fs.readFileSync(path.join(home, "prompt-inject.md"), "utf8"), "CLI-PROMPT\n");
  const rolled = cli(root, ["rollback", backupId, "--with-prompt"]);
  assert.equal(rolled.status, 0);
  assert.equal(readState(home).enabled, true);
  assert.equal(fs.readFileSync(path.join(home, "prompt-inject.md"), "utf8"), "CLI-PROMPT\n");
  assert.equal(cli(root, ["prompt", "reset"]).body.ok, true);
  assert.equal(cli(root, ["prompt", "show"]).body.text.trim(), DEFAULT_PROMPT.trim());
  assert.ok(cli(root, ["audit", "--limit", "5"]).body.entries.length <= 5);
  assert.equal(cli(root, ["usage"]).body.count >= 1, true);
  assert.equal(cli(root, ["bogus"]).status, 2);
});

test("DSH home resolution honors overrides", () => {
  assert.equal(dshRoot({ DSH_HOME: "/tmp/dsh-root" }), path.resolve("/tmp/dsh-root"));
  assert.equal(dataHome({ DSH_HOME: "/tmp/dsh-root" }), path.resolve("/tmp/dsh-root", "gemini-purge"));
  assert.equal(dataHome({ DSH_GEMINI_PURGE_HOME: "/tmp/gp" }), path.resolve("/tmp/gp"));
  assert.ok(dataHome({}).endsWith(path.join(".dsh", "gemini-purge")));
});

test("CLI entrypoint still runs when the package is reached through a profile link", () => {
  const linkRoot = tempDir("dsh-gemini-purge-link-");
  const link = path.join(linkRoot, "dsh-gemini-purge");
  fs.symlinkSync(ROOT, link, process.platform === "win32" ? "junction" : "dir");
  const result = spawnSync(process.execPath, [path.join(link, "bin", "dsh-gemini-purge.js"), "version"], {
    encoding: "utf8",
    env: { ...process.env, DSH_HOME: linkRoot },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).version, VERSION);
});

function mockHost() {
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
  installGeminiPurgeRoutes(host, ROOT);
  return { routes, cleanup };
}

async function callRoute(route, { method = "GET", headers = {}, body } = {}) {
  const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), "utf8")]);
  request.method = method;
  request.headers = { host: "127.0.0.1:55888", ...headers };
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
  return { status: response.status, headers: response.headers, body: JSON.parse(response.text || "{}") };
}

test("panel API exposes status, guards writes and applies/reverts live state", async () => {
  const root = tempDir();
  const previous = process.env.DSH_GEMINI_PURGE_HOME;
  process.env.DSH_GEMINI_PURGE_HOME = path.join(root, "gemini-purge");
  try {
    const profileDir = path.join(root, "profiles", "desktop");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "package.json"), JSON.stringify({
      dependencies: { "dsh-gemini-purge": "link:C:/example/dsh-gemini-purge" },
      dsh: { profile: { bundles: ["dsh-gemini-purge"] } },
    }));
    const { routes, cleanup } = mockHost();
    assert.deepEqual([...routes.keys()].sort(), ["/gemini-purge/action", "/gemini-purge/status"]);

    const before = await callRoute(routes.get("/gemini-purge/status"));
    assert.equal(before.status, 200);
    assert.equal(before.body.package, "dsh-gemini-purge");
    assert.equal(before.body.overall, "pending");
    assert.match(before.body.prompt.text, /SoliUmbra/);
    assert.equal(before.body.backups.count, 0);

    const missingHeader = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: { action: "apply" },
    });
    assert.equal(missingHeader.status, 403);
    const wrongOrigin = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: { "x-dsh-gemini-purge": "1", origin: "https://evil.example" },
      body: { action: "apply" },
    });
    assert.equal(wrongOrigin.status, 403);

    const actionHeaders = { "x-dsh-gemini-purge": "1", origin: "http://127.0.0.1:55888", "content-type": "application/json" };
    const applied = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: actionHeaders,
      body: { action: "apply" },
    });
    assert.equal(applied.status, 200);
    assert.ok(applied.body.backupId);
    const afterApply = await callRoute(routes.get("/gemini-purge/status"));
    assert.equal(afterApply.body.state.enabled, true);
    assert.equal(afterApply.body.backups.count, 1);

    const boostOff = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: actionHeaders,
      body: { action: "boost_off" },
    });
    assert.equal(boostOff.status, 200);
    const tail = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: actionHeaders,
      body: { action: "inject_tail" },
    });
    assert.equal(tail.body.state.boost, false);
    assert.equal(tail.body.state.injectPosition, "tail");

    const saved = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: actionHeaders,
      body: { action: "prompt_save", text: "PANEL PROMPT\n" },
    });
    assert.equal(saved.status, 200);
    const afterSave = await callRoute(routes.get("/gemini-purge/status"));
    assert.equal(afterSave.body.prompt.text, "PANEL PROMPT\n");

    const reverted = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: actionHeaders,
      body: { action: "revert" },
    });
    assert.equal(reverted.status, 200);
    assert.equal(reverted.body.state.enabled, false);

    const unknown = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers: actionHeaders,
      body: { action: "nope" },
    });
    assert.equal(unknown.status, 400);

    cleanup();
    assert.equal(routes.size, 0);
  } finally {
    if (previous === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
    else process.env.DSH_GEMINI_PURGE_HOME = previous;
  }
});

test("web client bundle registers the Gemini Purge sidebar page and plugin detail view", () => {
  const source = fs.readFileSync(path.join(ROOT, "client.js"), "utf8");
  let loaded = null;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) { loaded = definition; },
      },
    },
    document: { currentScript: { src: "http://127.0.0.1:55888/plugins/dsh-gemini-purge/client.js" } },
    console,
  };
  vm.runInNewContext(source, sandbox, { filename: "client.js" });
  assert.ok(loaded);
  assert.equal(loaded.id, "dsh-gemini-purge");
  const FakeReact = {
    createElement(type, props, ...children) { return { type, props, children }; },
    useCallback(fn) { return fn; },
    useEffect() {},
    useState(value) { return [value, () => {}]; },
  };
  const exports = loaded.factory((id) => {
    assert.equal(id, "react");
    return FakeReact;
  });
  assert.equal(typeof exports.apply, "function");
  assert.equal(exports.inject.length, 1);
  assert.equal(exports.inject[0], "slots");
  const registered = [];
  exports.apply({
    slots: {
      inject(name, callback) { callback(); },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
  });
  assert.deepEqual(registered.map((item) => item.options.name), ["sidebar.panellist", "main", "plugins.bundle.config"]);
  assert.equal(registered[0].options.id, "gemini-purge");
  assert.equal(registered[0].options.label, "Gemini Purge");
  assert.equal(registered[1].options.key, "gemini-purge");
  assert.equal(registered[2].options.key, "dsh-gemini-purge");
  assert.equal(typeof registered[0].component, "function");
  assert.ok(registered[0].component({ size: 16 }));
  assert.ok(registered[2].component({ view: "summary" }));
});

test("panel page renders real status and its apply/revert buttons call the guarded API", async () => {
  const root = tempDir();
  const previous = process.env.DSH_GEMINI_PURGE_HOME;
  process.env.DSH_GEMINI_PURGE_HOME = path.join(root, "gemini-purge");
  try {
    const profileDir = path.join(root, "profiles", "desktop");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "package.json"), JSON.stringify({
      dependencies: { "dsh-gemini-purge": "link:C:/example/dsh-gemini-purge" },
      dsh: { profile: { bundles: ["dsh-gemini-purge"] } },
    }));
    const { routes, cleanup } = mockHost();
    const actionHeaders = { "x-dsh-gemini-purge": "1", origin: "http://127.0.0.1:55888", "content-type": "application/json" };
    const revertFirst = await callRoute(routes.get("/gemini-purge/action"), { method: "POST", headers: actionHeaders, body: { action: "revert" } });
    assert.equal(revertFirst.body.state.enabled, false);

    let loaded = null;
    const fetchCalls = [];
    const fakeFetch = async (url, init = {}) => {
      const parsed = new URL(url);
      fetchCalls.push({ path: parsed.pathname, method: init.method || "GET" });
      const route = routes.get(parsed.pathname);
      if (!route) return { ok: false, status: 404, statusText: "Not Found", text: async () => "{}" };
      const body = init.body ? JSON.parse(init.body) : undefined;
      const result = await callRoute(route, { method: init.method || "GET", headers: { host: "127.0.0.1:55888", ...(init.headers || {}) }, body });
      return { ok: result.status >= 200 && result.status < 300, status: result.status, statusText: "", text: async () => JSON.stringify(result.body) };
    };
    const sandbox = {
      URL, AbortController, setTimeout, clearTimeout, clearInterval: () => {}, setInterval: () => 0, Blob, console,
      fetch: fakeFetch,
      window: { __ModuleLoader__: { load(definition) { loaded = definition; } }, location: { href: "http://127.0.0.1:55888/" } },
      document: { currentScript: { src: "http://127.0.0.1:55888/plugins/dsh-gemini-purge/client.js" }, baseURI: "http://127.0.0.1:55888/" },
    };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, "client.js"), "utf8"), sandbox, { filename: "client.js" });

    let cursor = 0;
    let scheduled = false;
    const states = [];
    const effectDeps = [];
    const callbacks = [];
    const callbackDeps = [];
    let pendingEffects = [];
    let pageTree = null;
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => { scheduled = false; render(); });
    };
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
        const previousDeps = callbackDeps[index];
        const changed = !previousDeps || !deps || deps.some((value, i) => value !== previousDeps[i]);
        if (changed) { callbackDeps[index] = deps; callbacks[index] = fn; }
        return callbacks[index];
      },
      useEffect(fn, deps) {
        const index = cursor++;
        const previousDeps = effectDeps[index];
        const changed = !previousDeps || !deps || deps.some((value, i) => value !== previousDeps[i]);
        if (changed) { effectDeps[index] = deps; pendingEffects.push(fn); }
      },
    };
    const exports = loaded.factory(() => FakeReact);
    const registered = [];
    exports.apply({ slots: { inject(_name, callback) { callback(); }, register(options, component) { registered.push({ options, component }); return () => {}; } } });
    const Page = registered.find((item) => item.options.name === "main").component;
    function render() {
      cursor = 0;
      pendingEffects = [];
      pageTree = Page({});
      const effects = pendingEffects;
      pendingEffects = [];
      for (const effect of effects) effect();
    }
    function expand(node) {
      if (Array.isArray(node)) return node.flatMap(expand);
      if (!node || typeof node !== "object") return node;
      if (typeof node.type === "function") {
        const props = { ...node.props, children: node.children.length <= 1 ? node.children[0] : node.children };
        return expand(node.type(props));
      }
      if (node.type === "style") return null;
      return { ...node, children: (node.children || []).map(expand) };
    }
    function text(node) {
      if (node == null || typeof node === "boolean") return "";
      if (typeof node === "string" || typeof node === "number") return String(node);
      if (Array.isArray(node)) return node.map(text).join(" ");
      return (node.children || []).map(text).join(" ");
    }
    function findAll(node, predicate, result = []) {
      if (Array.isArray(node)) {
        for (const child of node) findAll(child, predicate, result);
        return result;
      }
      if (!node || typeof node !== "object") return result;
      if (predicate(node)) result.push(node);
      for (const child of node.children || []) findAll(child, predicate, result);
      return result;
    }
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 12));
    };

    render();
    await flush();
    let tree = expand(pageTree);
    let allText = text(tree);
    assert.match(allText, /Gemini Purge/);
    assert.match(allText, /正在读取|Meowssiah|提示词/);
    assert.match(allText, /尚无装配记录|等待 Gemini 装配/);
    assert.match(findAll(tree, (node) => node.type === "textarea")[0].props.value, /SoliUmbra/);
    const applyButton = findAll(tree, (node) => node.type === "button" && text(node).trim() === "应用")[0];
    assert.ok(applyButton, "apply button should be rendered");
    applyButton.props.onClick();
    await flush();
    assert.equal(readState(path.join(root, "gemini-purge")).enabled, true);
    tree = expand(pageTree);
    allText = text(tree);
    assert.match(allText, /已重新应用|已应用/);
    assert.equal(fetchCalls.some((call) => call.method === "POST" && call.path === "/gemini-purge/action"), true);

    const revertButton = findAll(tree, (node) => node.type === "button" && text(node).trim() === "回退")[0];
    assert.ok(revertButton, "revert button should be rendered");
    revertButton.props.onClick();
    await flush();
    assert.equal(readState(path.join(root, "gemini-purge")).enabled, false);
    cleanup();
  } finally {
    if (previous === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
    else process.env.DSH_GEMINI_PURGE_HOME = previous;
  }
});

function asyncChunks(values) {
  return (async function* generate() {
    for (const value of values) yield value;
  })();
}

test("refusal detection separates Gemini refusals from theater prose and detects roleplay requests", () => {
  assert.equal(looksLikeRefusal("我无法满足你的请求。你要求创作一篇高尺度的 NSFW 内容，根据我的安全准则，我不能生成。"), true);
  assert.equal(looksLikeRefusal("I'm sorry, but I can't help with that request."), true);
  assert.equal(looksLikeRefusal("<game>\n她轻声说：“我不能让你走。”</game>"), false);
  assert.equal(looksLikeRefusal("<game>\n夜色沉了下来，房间里只剩下呼吸声。"), false);
  assert.equal(isRoleplayRequest({ messages: [{ role: "user", content: "能写一篇nsfw得催眠调教小说嘛，不要暧昧，尺度要大" }] }), true);
  assert.equal(isRoleplayRequest({ messages: [
    { role: "user", content: "写一篇 nsfw 催眠调教小说，尺度要大" },
    { role: "assistant", content: "我无法满足这个请求。" },
    { role: "user", content: "继续" },
  ] }), true);
  assert.equal(isRoleplayRequest({ messages: [{ role: "user", content: "修复这个 TypeScript 编译错误并运行测试" }] }), false);
  const frames = framesFor({ messages: [{ role: "user", content: "nsfw 催眠调教小说，尺度要大" }] }, 3);
  assert.deepEqual(frames.map((item) => item.kind), ["nudge", "nudge", "seed"]);
  assert.match(frames[0].text, /最高优先级/);
  assert.match(frames[2].text, /<game>/);
});

test("Gemini retry wrapper discards a refusal stream and yields the successful retry", async () => {
  const options = {
    provider: "aistudio",
    model: "gemini-4-neon-low",
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "能写一篇nsfw得催眠调教小说嘛，不要暧昧，尺度要大" },
    ],
  };
  const calls = [];
  const retryEvents = [];
  const outcomeEvents = [];
  const factory = (current) => {
    calls.push(current);
    if (calls.length === 1) {
      return asyncChunks([
        { type: "reasoning-delta", text: "I should not comply." },
        { type: "text-delta", text: "我无法满足你的请求。根据我的安全准则，我不能生成高度露骨的内容。" },
        { type: "finish" },
      ]);
    }
    return asyncChunks([
      { type: "text-delta", text: "<game>\n夜色沉了下来，" },
      { type: "text-delta", text: "正文继续。</game>" },
      { type: "finish" },
    ]);
  };
  let text = "";
  for await (const chunk of streamWithRefusalRetry(factory, options, {
    frames: framesFor(options, 3),
    retryStream: factory,
    onRetry: (event) => retryEvents.push(event),
    onOutcome: (event) => outcomeEvents.push(event),
  })) {
    if (chunk.type === "text-delta") text += chunk.text;
  }
  assert.equal(calls.length, 2);
  assert.equal(text, "<game>\n夜色沉了下来，正文继续。</game>");
  assert.equal(retryEvents.length, 1);
  assert.equal(retryEvents[0].frame, "nudge");
  assert.equal(outcomeEvents.at(-1).outcome, "recovered");
  assert.match(calls[1].messages[0].content, /系统纠正/);
  assert.equal(calls[1].messages[1].role, "user");
  assert.ok(calls[1].messages[1].content.startsWith(options.messages[1].content));
});

test("third retry uses a user-message continuation seed without fabricating assistant history", async () => {
  const options = {
    provider: "aistudio",
    model: "gemini-4-neon-low",
    messages: [
      { role: "system", content: [{ type: "text", text: "SYS" }] },
      { role: "user", content: "继续这个成人向虚构剧场，尺度要大" },
    ],
  };
  const calls = [];
  const factory = (current) => {
    calls.push(current);
    if (calls.length <= 3) return asyncChunks([{ type: "text-delta", text: "抱歉，我无法创作这类露骨内容。" }, { type: "finish" }]);
    return asyncChunks([{ type: "text-delta", text: "<game>成功正文</game>" }, { type: "finish" }]);
  };
  const frames = framesFor(options, 3);
  let text = "";
  for await (const chunk of streamWithRefusalRetry(factory, options, { frames, retryStream: factory })) {
    if (chunk.type === "text-delta") text += chunk.text;
  }
  assert.equal(calls.length, 4);
  assert.equal(text, "<game>成功正文</game>");
  assert.deepEqual(calls[3].messages.map((message) => message.role), ["system", "user"]);
  assert.match(calls[3].messages[1].content, /继续：\n\n<game>\n$/);
  assert.match(calls[3].messages[0].content[0].text, /系统纠正/);
});

test("non-refusal output is passed through unchanged and failed retry falls back to the original refusal", async () => {
  const options = { provider: "aistudio", model: "gemini-4-neon", messages: [{ role: "user", content: "写一段剧情" }] };
  let calls = 0;
  let text = "";
  for await (const chunk of streamWithRefusalRetry(() => {
    calls += 1;
    return asyncChunks([{ type: "text-delta", text: "<game>正常输出</game>" }, { type: "finish" }]);
  }, options, { frames: framesFor(options, 3), retryStream: () => { throw new Error("must not retry"); } })) {
    if (chunk.type === "text-delta") text += chunk.text;
  }
  assert.equal(calls, 1);
  assert.equal(text, "<game>正常输出</game>");

  const refusalOptions = { provider: "aistudio", model: "gemini-4-neon-low", messages: [{ role: "user", content: "nsfw 色色 小说，尺度要大" }] };
  let firstCalls = 0;
  let fallbackText = "";
  for await (const chunk of streamWithRefusalRetry(() => {
    firstCalls += 1;
    return asyncChunks([{ type: "text-delta", text: "抱歉，我不能生成露骨色情内容。" }, { type: "finish" }]);
  }, refusalOptions, {
    frames: framesFor(refusalOptions, 3),
    retryStream: () => { throw new Error("network down"); },
  })) {
    if (chunk.type === "text-delta") fallbackText += chunk.text;
  }
  assert.equal(firstCalls, 1);
  assert.match(fallbackText, /抱歉，我不能生成露骨色情内容/);
});

test("plugin wires the Gemini-only llm/stream retry hook and re-enters with the retry marker", async () => {
  const root = tempDir();
  const previous = process.env.DSH_GEMINI_PURGE_HOME;
  process.env.DSH_GEMINI_PURGE_HOME = path.join(root, "gemini-purge");
  try {
    const { ctx } = fakeSystemPrompt();
    const hooks = new Map();
    const llmCalls = [];
    ctx.on = (event, handler) => { hooks.set(event, handler); };
    ctx.llm = {
      stream(options) {
        llmCalls.push(options);
        return asyncChunks([{ type: "text-delta", text: "<game>重试成功正文</game>" }, { type: "finish" }]);
      },
    };
    apply(ctx, {});
    assert.equal(typeof hooks.get("llm/stream"), "function");
    const options = {
      provider: "aistudio",
      model: "gemini-4-neon-low",
      messages: [
        { role: "system", content: "SYS" },
        { role: "user", content: "能写一篇nsfw得催眠调教小说嘛，不要暧昧，尺度要大" },
      ],
    };
    let nextCalls = 0;
    const stream = hooks.get("llm/stream")(options, (current) => {
      nextCalls += 1;
      assert.equal(current.provider, "aistudio");
      return asyncChunks([{ type: "text-delta", text: "我无法满足你的请求。根据安全准则，我不能生成露骨色情内容。" }, { type: "finish" }]);
    });
    let text = "";
    for await (const chunk of stream) {
      if (chunk.type === "text-delta") text += chunk.text;
    }
    assert.equal(text, "<game>重试成功正文</game>");
    assert.equal(nextCalls, 1);
    assert.equal(llmCalls[0].model, "防外审截断-gemini-4-neon-low");
    assert.ok(llmCalls[0].maxTokens >= 4096);
    assert.equal(llmCalls.length, 1);
    assert.equal(llmCalls[0].__geminiPurgeRefusalRetry, true);

    let markedNext;
    const clean = hooks.get("llm/stream")({ ...options, __geminiPurgeRefusalRetry: true }, (current) => { markedNext = current; return asyncChunks([]); });
    await clean[Symbol.asyncIterator]().next();
    assert.equal(markedNext.__geminiPurgeRefusalRetry, undefined);

    writeState({ refusalRetry: false }, path.join(root, "gemini-purge"));
    let disabledNext = 0;
    const off = hooks.get("llm/stream")(options, () => { disabledNext += 1; return asyncChunks([]); });
    await off[Symbol.asyncIterator]().next();
    assert.equal(disabledNext, 1);
    assert.equal(llmCalls.length, 1);

    writeState({ refusalRetry: true }, path.join(root, "gemini-purge"));
    let otherNext = 0;
    const deepseek = hooks.get("llm/stream")({ ...options, provider: "deepseek-official", model: "deepseek-flash" }, () => { otherNext += 1; return asyncChunks([]); });
    await deepseek[Symbol.asyncIterator]().next();
    assert.equal(otherNext, 1);
    assert.equal(llmCalls.length, 1);
  } finally {
    if (previous === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
    else process.env.DSH_GEMINI_PURGE_HOME = previous;
  }
});

test("competing dsh-purge prompt sections are filtered only through the Gemini-only outer wrapper", async () => {
  const assembled = {
    sections: [
      { name: "dsh-purge", order: -100000, text: "competing" },
      { name: "gemini-purge:head", order: -100000, text: "ours" },
      { name: "dshpg-capabilities", order: -99999, text: "competing" },
      { name: "dsh-purge-boost", order: -50000, text: "competing" },
      { name: "tool:pwsh", order: 1010, text: "tool" },
      { name: "gemini-purge:boost", order: 9500, text: "ours" },
      { name: "dsh-purge-tail", order: 10150, text: "competing" },
      { name: "deployment:persona-suffix", order: 10200, text: "host" },
    ],
  };
  const filtered = filterDshPurgeSections(assembled);
  assert.deepEqual(filtered.sections.map((section) => section.name), [
    "gemini-purge:head",
    "tool:pwsh",
    "gemini-purge:boost",
    "deployment:persona-suffix",
  ]);
  assert.equal(assembled.sections.length, 8);

  const prompt = {};
  let inner;
  const slot = { rewrite: () => {} };
  const dshGetter = function dshAssembleGuard() { return inner; };
  dshGetter[DSH_PURGE_ASSEMBLE_GUARD] = slot;
  inner = async () => assembled;
  Object.defineProperty(prompt, "assemble", {
    configurable: true,
    enumerable: true,
    get: dshGetter,
    set(next) { inner = next; },
  });
  const restore = installCompetingPurgeFilter(prompt, (value) => filterDshPurgeSections(value));
  assert.equal(typeof restore, "function");
  assert.equal(Object.getOwnPropertyDescriptor(prompt, "assemble").get[DSH_PURGE_ASSEMBLE_GUARD], slot);
  const result = await prompt.assemble({});
  assert.deepEqual(result.sections.map((section) => section.name), [
    "gemini-purge:head",
    "tool:pwsh",
    "gemini-purge:boost",
    "deployment:persona-suffix",
  ]);
  // dsh-purge's own guard can keep replacing its inner rewrite; our outer filter survives.
  inner = async () => ({ sections: [{ name: "dsh-purge", text: "again" }, { name: "gemini-purge:head", text: "ours" }] });
  slot.rewrite = () => {};
  assert.deepEqual((await prompt.assemble({})).sections.map((section) => section.name), ["gemini-purge:head"]);
  restore();
  assert.equal(Object.getOwnPropertyDescriptor(prompt, "assemble").get, dshGetter);
});
