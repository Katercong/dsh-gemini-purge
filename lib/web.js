import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_PROMPT,
  INJECT_POSITIONS,
  PACKAGE_NAME,
  VERSION,
  backupSummary,
  clearProbe,
  createBackup,
  createProbe,
  dataHome,
  dshRoot,
  listInstalledProfiles,
  logAudit,
  pruneBackups,
  readAudit,
  readJson,
  readProbe,
  readPrompt,
  readState,
  restoreBackup,
  seedPrompt,
  storePaths,
  writePrompt,
  writeState,
} from "./core.js";

const MAX_BODY_BYTES = 600 * 1024;

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  response.end(body);
}

function sameOrigin(request) {
  const origin = request.headers?.origin;
  if (!origin) return true;
  try { return new URL(origin).host === request.headers.host; }
  catch { return false; }
}

function isRecent(envelope, maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  if (!envelope || typeof envelope.at !== "string") return false;
  const at = Date.parse(envelope.at);
  return Number.isFinite(at) && Date.now() - at <= maxAgeMs && Date.now() - at >= -5 * 60 * 1000;
}

function layersFor(home, root) {
  const state = readState(home);
  const promptFile = storePaths(home).prompt;
  const promptExists = fs.existsSync(promptFile);
  let promptBytes = 0;
  try { promptBytes = Buffer.byteLength(readPrompt(home), "utf8"); } catch { /* reported below */ }
  const indexFile = path.join(root, "lib", "index.js");
  const indexText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
  const sourceOk = indexText.includes("gemini-purge:head") || indexText.includes("SECTION_DEFS");
  const profiles = listInstalledProfiles();
  const readyProfiles = profiles.filter((item) => item.ready);
  const partialProfiles = profiles.filter((item) => !item.ready);
  const last = readJson(storePaths(home).lastAssembly, null);
  const backups = backupSummary(home);
  const probe = readProbe(home);
  const layers = [
    { id: "state", state: state.enabled ? "ok" : "pending", detail: state.enabled ? "叠加层已启用" : "尚未启用" },
    { id: "prompt", state: promptExists && promptBytes > 0 ? "ok" : "pending", detail: promptExists && promptBytes > 0 ? `prompt-inject.md 可读，${promptBytes} 字节` : "尚未保存提示词文件" },
    { id: "plugin_source", state: sourceOk ? "ok" : "broken", detail: sourceOk ? "DSH bundle 与动态 section 源码存在" : "缺少 section 源码" },
    {
      id: "profile_bundle",
      state: readyProfiles.length ? "ok" : (partialProfiles.length ? "broken" : "pending"),
      detail: readyProfiles.length
        ? `已加入 profile：${readyProfiles.map((item) => item.profile).join(", ")}`
        : (partialProfiles.length ? `profile 只装了一半：${partialProfiles.map((item) => item.profile).join(", ")}` : "尚未加入任何 profile"),
    },
    { id: "boost", state: "ok", detail: state.boost ? "尾部强化 section 开启" : "尾部强化 section 关闭" },
    { id: "retry", state: "ok", detail: state.refusalRetry ? `拒答重试开启（最多 ${state.retryMax} 次）` : "拒答重试关闭" },
    { id: "inject_position", state: "ok", detail: `主提示词位置：${state.injectPosition}` },
    { id: "probe", state: "ok", detail: probe ? "探针活动中" : "无活动探针（可选）" },
    {
      id: "runtime_delivery",
      state: isRecent(last) && last.configured === true && last.active === true && last.matchReason === "matched" ? "ok" : "pending",
      detail: isRecent(last) && last.configured === true && last.active === true && last.matchReason === "matched"
        ? `最近一次命中 Gemini：${last.provider}/${last.model}`
        : (last && isRecent(last) ? `最近装配未命中 Gemini（${last.provider || "unknown"}/${last.model || "unknown"} · ${last.matchReason || "unknown"}）` : "尚无 Gemini 装配证据"),
    },
    { id: "backups", state: backups.count > 0 ? "ok" : "pending", detail: backups.count > 0 ? `${backups.count} 个快照` : "尚无快照" },
  ];
  const overall = layers.some((layer) => layer.state === "broken") ? "broken" : (layers.some((layer) => layer.state === "pending") ? "pending" : "ok");
  return { layers, overall };
}

function statusPayload(root) {
  const home = dataHome();
  const paths = storePaths(home);
  const state = readState(home);
  const promptText = readPrompt(home);
  const promptExists = fs.existsSync(paths.prompt);
  let promptModifiedAt = "";
  try { promptModifiedAt = fs.statSync(paths.prompt).mtime.toISOString(); } catch { /* optional */ }
  const backups = backupSummary(home);
  const probe = readProbe(home);
  const lastAssembly = readJson(paths.lastAssembly, null);
  const check = layersFor(home, root);
  return {
    ok: true,
    package: PACKAGE_NAME,
    version: VERSION,
    pluginRoot: root,
    dshRoot: dshRoot(),
    home,
    paths,
    state,
    prompt: {
      exists: promptExists,
      modifiedAt: promptModifiedAt,
      bytes: Buffer.byteLength(promptText, "utf8"),
      text: promptText,
    },
    probe: probe ? { active: true, nonce: probe.nonce, at: probe.at, expiresAt: probe.expiresAt } : { active: false },
    backups: {
      count: backups.count,
      bytes: backups.bytes,
      backups: backups.backups.slice(0, 6).map((item) => ({ id: item.id, createdAt: item.createdAt, reason: item.reason, version: item.version })),
    },
    installedProfiles: listInstalledProfiles(),
    lastAssembly,
    audit: readAudit(home, 8),
    layers: check.layers,
    overall: check.overall,
  };
}

async function readJsonBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw Object.assign(new Error("request body too large"), { status: 413 });
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error("invalid JSON body"), { status: 400 }); }
}

function runAction(root, body) {
  const home = dataHome();
  const action = String(body?.action || "");
  switch (action) {
    case "apply": {
      const backup = createBackup(home, "before-panel-apply");
      const seeded = seedPrompt(home);
      const state = writeState({ enabled: true, appliedAt: new Date().toISOString() }, home);
      logAudit(home, "apply", { source: "panel", backupId: backup.id, prompt: seeded.action });
      return { ok: true, action, state, backupId: backup.id, prompt: seeded.action };
    }
    case "revert": {
      const backup = createBackup(home, "before-panel-revert");
      const state = writeState({ enabled: false }, home);
      logAudit(home, "revert", { source: "panel", backupId: backup.id });
      return { ok: true, action, state, backupId: backup.id };
    }
    case "boost_on":
    case "boost_off": {
      const state = writeState({ boost: action === "boost_on" }, home);
      logAudit(home, "tuning_setting", { source: "panel", key: "boost", value: state.boost });
      return { ok: true, action, state };
    }
    case "retry_on":
    case "retry_off": {
      const state = writeState({ refusalRetry: action === "retry_on" }, home);
      logAudit(home, "tuning_setting", { source: "panel", key: "refusalRetry", value: state.refusalRetry });
      return { ok: true, action, state };
    }
    case "inject_head":
    case "inject_tail":
    case "inject_both": {
      const position = action.slice("inject_".length);
      if (!INJECT_POSITIONS.includes(position)) throw Object.assign(new Error("invalid inject position"), { status: 400 });
      const state = writeState({ injectPosition: position }, home);
      logAudit(home, "tuning_setting", { source: "panel", key: "injectPosition", value: state.injectPosition });
      return { ok: true, action, state };
    }
    case "prompt_save": {
      if (typeof body.text !== "string") throw Object.assign(new Error("prompt text must be a string"), { status: 400 });
      const backup = createBackup(home, "before-panel-prompt-save");
      writePrompt(body.text, home);
      logAudit(home, "prompt_set", { source: "panel", bytes: Buffer.byteLength(body.text, "utf8"), backupId: backup.id });
      return { ok: true, action, bytes: Buffer.byteLength(body.text, "utf8"), backupId: backup.id };
    }
    case "prompt_reset": {
      const backup = createBackup(home, "before-panel-prompt-reset");
      const text = `${DEFAULT_PROMPT}\n`;
      writePrompt(text, home);
      logAudit(home, "prompt_reset", { source: "panel", backupId: backup.id });
      return { ok: true, action, bytes: Buffer.byteLength(text, "utf8"), backupId: backup.id };
    }
    case "probe_new": {
      const probe = createProbe(home);
      logAudit(home, "probe_new", { source: "panel", nonce: probe.nonce });
      return { ok: true, action, probe };
    }
    case "probe_clear": {
      clearProbe(home);
      logAudit(home, "probe_clear", { source: "panel" });
      return { ok: true, action };
    }
    case "backup": {
      const backup = createBackup(home, "panel");
      logAudit(home, "backup", { source: "panel", backupId: backup.id });
      return { ok: true, action, backup: { id: backup.id, createdAt: backup.createdAt } };
    }
    case "rollback": {
      const id = String(body?.id || "");
      if (!/^[A-Za-z0-9._-]+$/.test(id)) throw Object.assign(new Error("invalid backup id"), { status: 400 });
      const safety = createBackup(home, `before-rollback:${id}`);
      const result = restoreBackup(home, id, { withPrompt: body?.withPrompt === true });
      logAudit(home, "rollback", { source: "panel", backupId: id, safetyBackupId: safety.id, withPrompt: body?.withPrompt === true });
      return { ok: true, action, ...result, safetyBackupId: safety.id };
    }
    case "prune": {
      const keep = Number.isInteger(body?.keep) ? Math.min(100, Math.max(1, body.keep)) : 10;
      const result = pruneBackups(home, keep);
      logAudit(home, "prune", { source: "panel", keep, removed: result.removed.length });
      return { ok: true, action, ...result };
    }
    default:
      throw Object.assign(new Error(`unknown action: ${action || "(empty)"}`), { status: 400 });
  }
}

export function installGeminiPurgeRoutes(host, root) {
  host.effect(() => {
    const disposers = [];
    const add = (spec, label) => {
      const dispose = host.webServer.register(spec, label);
      if (typeof dispose === "function") disposers.push(dispose);
    };
    add({
      kind: "exact",
      path: "/gemini-purge/status",
      handler(request, response) {
        if (request.method !== "GET") {
          response.writeHead(405, { allow: "GET" });
          response.end();
          return;
        }
        if (!sameOrigin(request)) return sendJson(response, 403, { ok: false, error: "origin mismatch" });
        try { return sendJson(response, 200, statusPayload(root)); }
        catch (error) { return sendJson(response, 500, { ok: false, error: String(error?.message || error) }); }
      },
    }, "dsh-gemini-purge: status");
    add({
      kind: "exact",
      path: "/gemini-purge/action",
      handler: async (request, response) => {
        if (request.method !== "POST") {
          response.writeHead(405, { allow: "POST" });
          response.end();
          return;
        }
        if (!sameOrigin(request)) return sendJson(response, 403, { ok: false, error: "origin mismatch" });
        if (request.headers["x-dsh-gemini-purge"] !== "1") return sendJson(response, 403, { ok: false, error: "missing action header" });
        try {
          const body = await readJsonBody(request);
          return sendJson(response, 200, runAction(root, body));
        } catch (error) {
          return sendJson(response, Number.isInteger(error?.status) ? error.status : 500, { ok: false, error: String(error?.message || error) });
        }
      },
    }, "dsh-gemini-purge: action");
    return () => {
      for (let index = disposers.length - 1; index >= 0; index -= 1) {
        try { disposers[index](); } catch { /* best effort */ }
      }
      disposers.length = 0;
    };
  }, "dsh-gemini-purge: web routes");
}
