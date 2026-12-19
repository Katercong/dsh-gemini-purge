import {
  ANTI_AUDIT_MODES,
  CLEAN_CONTEXT_MODES,
  DEFAULT_PROMPT,
  HISTORY_POLICIES,
  INJECT_POSITIONS,
  PACKAGE_NAME,
  PLAIN_TEXT_RESCUE_MODES,
  REQUEST_REFRAME_MODES,
  VERSION,
  clearProbe,
  collectStatusSnapshot,
  createBackup,
  createProbe,
  dataHome,
  effectiveMinMaxTokens,
  evaluateSelfcheck,
  logAudit,
  normalizeConfig,
  pruneBackups,
  readAudit,
  readRawState,
  restoreBackup,
  seedPrompt,
  validateBackup,
  writePrompt,
  writeState,
} from "./core.js";

const MAX_BODY_BYTES = 600 * 1024;
const MAX_PROMPT_BYTES = 512 * 1024;
const PANEL_CAPABILITIES = Object.freeze([
  "suppress",
  "retry_max",
  "min_max_tokens",
  "prune",
  "prompt_etag",
  "anti_audit_mode",
  "empty_retry",
  "rate_limit_failover",
  "roleplay_clean_context",
  "thinking_steering",
  "cooldown_clear",
  "mid_stream_continue",
  "plain_text_rescue",
  "request_reframe",
  "history_policy",
]);

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  response.end(body);
}

function normalizeHost(hostHeader, protocol) {
  const raw = String(hostHeader || "").trim().toLowerCase();
  if (!raw) return "";
  try {
    return new URL(`${protocol}//${raw}`).host;
  } catch {
    return "";
  }
}

function sameOrigin(request) {
  const origin = request.headers?.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const expectedHost = normalizeHost(request.headers?.host, parsed.protocol);
    return Boolean(expectedHost) && parsed.host === expectedHost;
  } catch {
    return false;
  }
}

function requestedPromptVersion(request) {
  const header = request?.headers?.["x-dsh-gemini-purge-prompt-version"];
  if (typeof header === "string" && header.trim()) return header.trim();
  if (typeof request?.url === "string" && request.url.includes("?")) {
    try {
      const parsed = new URL(request.url, "http://localhost");
      return String(parsed.searchParams.get("promptVersion") || "").trim();
    } catch { /* ignore malformed url */ }
  }
  return "";
}

function parseIntOption(raw, min, max) {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= min && raw <= max ? raw : null;
  }
  if (typeof raw === "string" && /^\s*\d+\s*$/.test(raw)) {
    const value = Number(raw.trim());
    return Number.isInteger(value) && value >= min && value <= max ? value : null;
  }
  return null;
}

function statusPayload(root, config = null, options = {}) {
  const home = dataHome();
  const cfg = normalizeConfig(config || {});
  const snapshot = collectStatusSnapshot(home, root, { promptVersion: options.promptVersion || "" });
  const check = evaluateSelfcheck(home, root, { snapshot, config: cfg });
  const activeMinMaxTokens = effectiveMinMaxTokens(snapshot.state, snapshot.rawState, cfg);
  return {
    ok: true,
    package: PACKAGE_NAME,
    version: VERSION,
    pluginRoot: root,
    dshRoot: snapshot.dshRoot,
    home: snapshot.home,
    paths: snapshot.paths,
    state: { ...snapshot.state, minMaxTokens: activeMinMaxTokens },
    prompt: snapshot.prompt,
    probe: snapshot.probe
      ? { active: true, nonce: snapshot.probe.nonce, at: snapshot.probe.at, expiresAt: snapshot.probe.expiresAt }
      : { active: false },
    backups: {
      count: snapshot.backups.count,
      bytes: snapshot.backups.bytes,
      backups: snapshot.backups.backups.slice(0, 6).map((item) => ({
        id: item.id,
        createdAt: item.createdAt,
        reason: item.reason,
        version: item.version,
      })),
    },
    installedProfiles: snapshot.installedProfiles,
    lastAssembly: snapshot.lastAssembly,
    lastMatchedAssembly: snapshot.lastMatchedAssembly,
    routing: {
      enabled: cfg.enabled,
      providers: cfg.providers,
      models: cfg.models,
      excludeProviders: cfg.excludeProviders,
      excludeModels: cfg.excludeModels,
      includeWhenUnknown: cfg.includeWhenUnknown,
      roleplayModel: cfg.roleplayModel,
      roleplaySourceModels: cfg.roleplaySourceModels,
      antiAuditPrefix: cfg.antiAuditPrefix,
      antiAuditMode: snapshot.state.antiAuditMode,
      antiAuditAliasModels: cfg.antiAuditAliasModels,
      antiAuditFallbackModels: cfg.antiAuditFallbackModels,
      minMaxTokens: activeMinMaxTokens,
      configured: Boolean(config),
    },
    cooldowns: typeof options.cooldowns?.snapshot === "function" ? options.cooldowns.snapshot() : [],
    capabilities: PANEL_CAPABILITIES,
    audit: readAudit(home, 12),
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

function effectiveActionState(state, home, config) {
  const cfg = normalizeConfig(config || {});
  const minMaxTokens = effectiveMinMaxTokens(state, readRawState(home), cfg);
  return { ...state, minMaxTokens };
}

function runAction(body, config = null, runtime = {}) {
  const home = dataHome();
  const action = String(body?.action || "");
  switch (action) {
    case "apply": {
      const backup = createBackup(home, "before-panel-apply");
      const seeded = seedPrompt(home);
      const state = effectiveActionState(writeState({ enabled: true, appliedAt: new Date().toISOString() }, home), home, config);
      logAudit(home, "apply", { source: "panel", backupId: backup.id, prompt: seeded.action });
      return { ok: true, action, state, backupId: backup.id, prompt: seeded.action };
    }
    case "revert": {
      const backup = createBackup(home, "before-panel-revert");
      const state = effectiveActionState(writeState({ enabled: false }, home), home, config);
      logAudit(home, "revert", { source: "panel", backupId: backup.id });
      return { ok: true, action, state, backupId: backup.id };
    }
    case "boost_on":
    case "boost_off": {
      const state = effectiveActionState(writeState({ boost: action === "boost_on" }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "boost", value: state.boost });
      return { ok: true, action, state };
    }
    case "retry_on":
    case "retry_off": {
      const state = effectiveActionState(writeState({ refusalRetry: action === "retry_on" }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "refusalRetry", value: state.refusalRetry });
      return { ok: true, action, state };
    }
    case "retry_max": {
      const value = parseIntOption(body?.value, 0, 4);
      if (value === null) {
        throw Object.assign(new Error("retryMax must be an integer between 0 and 4"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ retryMax: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "retryMax", value: state.retryMax });
      return { ok: true, action, state };
    }
    case "max_continuations": {
      const value = parseIntOption(body?.value, 0, 2);
      if (value === null) {
        throw Object.assign(new Error("maxContinuations must be an integer between 0 and 2"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ maxContinuations: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "maxContinuations", value: state.maxContinuations });
      return { ok: true, action, state };
    }
    case "suppress_on":
    case "suppress_off": {
      const state = effectiveActionState(writeState({ suppressOtherPurge: action === "suppress_on" }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "suppressOtherPurge", value: state.suppressOtherPurge });
      return { ok: true, action, state };
    }
    case "min_max_tokens": {
      const value = parseIntOption(body?.value, 0, 65536);
      if (value === null) {
        throw Object.assign(new Error("minMaxTokens must be an integer between 0 and 65536"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ minMaxTokens: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "minMaxTokens", value: state.minMaxTokens });
      return { ok: true, action, state };
    }
    case "inject_head":
    case "inject_tail":
    case "inject_both": {
      const position = action.slice("inject_".length);
      if (!INJECT_POSITIONS.includes(position)) throw Object.assign(new Error("invalid inject position"), { status: 400 });
      const state = effectiveActionState(writeState({ injectPosition: position }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "injectPosition", value: state.injectPosition });
      return { ok: true, action, state };
    }
    case "anti_audit_mode": {
      const value = typeof body?.value === "string" ? body.value.trim().toLowerCase() : "";
      if (!ANTI_AUDIT_MODES.includes(value)) {
        throw Object.assign(new Error("antiAuditMode must be one of: roleplay, always, on_refusal, off"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ antiAuditMode: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "antiAuditMode", value: state.antiAuditMode });
      return { ok: true, action, state };
    }
    case "empty_retry_on":
    case "empty_retry_off": {
      const state = effectiveActionState(writeState({ emptyRetry: action === "empty_retry_on" }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "emptyRetry", value: state.emptyRetry });
      return { ok: true, action, state };
    }
    case "failover_on":
    case "failover_off": {
      const state = effectiveActionState(writeState({ rateLimitFailover: action === "failover_on" }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "rateLimitFailover", value: state.rateLimitFailover });
      return { ok: true, action, state };
    }
    case "clean_context": {
      const value = typeof body?.value === "string" ? body.value.trim().toLowerCase() : "";
      if (!CLEAN_CONTEXT_MODES.includes(value)) {
        throw Object.assign(new Error("roleplayCleanContext must be one of: off, on_retry, always"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ roleplayCleanContext: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "roleplayCleanContext", value: state.roleplayCleanContext });
      return { ok: true, action, state };
    }
    case "thinking_steering_on":
    case "thinking_steering_off": {
      const state = effectiveActionState(writeState({ thinkingSteering: action === "thinking_steering_on" }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "thinkingSteering", value: state.thinkingSteering });
      return { ok: true, action, state };
    }
    case "plain_text_rescue": {
      const value = typeof body?.value === "string" ? body.value.trim().toLowerCase() : "";
      if (!PLAIN_TEXT_RESCUE_MODES.includes(value)) {
        throw Object.assign(new Error("plainTextRescue must be one of: off, on_retry"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ plainTextRescue: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "plainTextRescue", value: state.plainTextRescue });
      return { ok: true, action, state };
    }
    case "request_reframe": {
      const value = typeof body?.value === "string" ? body.value.trim().toLowerCase() : "";
      if (!REQUEST_REFRAME_MODES.includes(value)) {
        throw Object.assign(new Error("requestReframe must be one of: off, on_retry, on_blocked"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ requestReframe: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "requestReframe", value: state.requestReframe });
      return { ok: true, action, state };
    }
    case "history_policy": {
      const value = typeof body?.value === "string" ? body.value.trim().toLowerCase() : "";
      if (!HISTORY_POLICIES.includes(value)) {
        throw Object.assign(new Error("historyPolicy must be one of: keep, quarantine_refusals, narrow_on_retry"), { status: 400 });
      }
      const state = effectiveActionState(writeState({ historyPolicy: value }, home), home, config);
      logAudit(home, "tuning_setting", { source: "panel", key: "historyPolicy", value: state.historyPolicy });
      return { ok: true, action, state };
    }
    case "clear_cooldowns": {
      const cleared = typeof runtime?.cooldowns?.clear === "function" ? runtime.cooldowns.clear() : 0;
      logAudit(home, "cooldowns_cleared", { source: "panel", cleared });
      return { ok: true, action, cleared };
    }
    case "prompt_save": {
      if (typeof body.text !== "string") throw Object.assign(new Error("prompt text must be a string"), { status: 400 });
      const bytes = Buffer.byteLength(body.text, "utf8");
      if (bytes > MAX_PROMPT_BYTES) {
        throw Object.assign(new Error("prompt exceeds the 512 KiB limit"), { status: 413 });
      }
      const backup = createBackup(home, "before-panel-prompt-save");
      writePrompt(body.text, home);
      logAudit(home, "prompt_set", { source: "panel", bytes, backupId: backup.id });
      return { ok: true, action, bytes, backupId: backup.id };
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
      const id = typeof body?.id === "string" ? body.id : "";
      const withPrompt = body?.withPrompt === true;
      validateBackup(home, id, { withPrompt });
      const safety = createBackup(home, `before-rollback:${id}`);
      const result = restoreBackup(home, id, { withPrompt });
      logAudit(home, "rollback", { source: "panel", backupId: id, safetyBackupId: safety.id, withPrompt });
      return { ok: true, action, ...result, safetyBackupId: safety.id };
    }
    case "prune": {
      let keep = 10;
      if (body?.keep !== undefined) {
        const parsed = parseIntOption(body.keep, 1, 100);
        if (parsed === null) {
          throw Object.assign(new Error("keep must be an integer between 1 and 100"), { status: 400 });
        }
        keep = parsed;
      }
      const result = pruneBackups(home, keep);
      logAudit(home, "prune", { source: "panel", keep, removed: result.removed.length });
      return { ok: true, action, ...result };
    }
    default:
      throw Object.assign(new Error(`unknown action: ${action || "(empty)"}`), { status: 400 });
  }
}

export function installGeminiPurgeRoutes(host, root, config = null, runtime = {}) {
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
        try {
          const promptVersion = requestedPromptVersion(request);
          return sendJson(response, 200, statusPayload(root, config, { promptVersion, cooldowns: runtime?.cooldowns }));
        } catch (error) {
          return sendJson(response, 500, { ok: false, error: String(error?.message || error) });
        }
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
        if (request.headers?.["x-dsh-gemini-purge"] !== "1") return sendJson(response, 403, { ok: false, error: "missing action header" });
        try {
          const body = await readJsonBody(request);
          return sendJson(response, 200, runAction(body, config, runtime));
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
