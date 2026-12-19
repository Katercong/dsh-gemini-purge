#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  backupSummary,
  clearProbe,
  collectStatusSnapshot,
  createBackup,
  createProbe,
  dataHome,
  ensureHome,
  evaluateSelfcheck,
  formatBytes,
  logAudit,
  normalizeConfig,
  pruneBackups,
  readAudit,
  readProbe,
  readPrompt,
  readState,
  restoreBackup,
  seedPrompt,
  storePaths,
  validateBackup,
  writePrompt,
  writeState,
} from "../lib/core.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOME = () => dataHome();
const PATHS = () => storePaths(HOME());

function emit(value, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  process.exitCode = exitCode;
}

function fail(message, exitCode = 2) {
  process.stdout.write(`${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
  process.exitCode = exitCode;
}

function usage() {
  return [
    `${PACKAGE_NAME} ${VERSION} — DSH Gemini execution overlay`,
    "",
    "Usage: dsh-gemini-purge <command> [options]",
    "",
    "Lifecycle:",
    "  status                       Paths, state, installed profiles and last assembly",
    "  apply                        Enable, seed prompt-inject.md and create a backup",
    "  revert                       Disable the overlay, keep prompt and tuning",
    "  enable | disable             Low-level switches used by the running plugin",
    "  selfcheck                    Layer-by-layer evidence (exit 1 when broken)",
    "",
    "Tuning:",
    "  boost [on|off|status]        Trailing reinforcement section",
    "  retry [on|off|max <0-4>|status]  Retry a Gemini refusal through llm/stream",
    "  retry-max [<0-4>|status]     Max refusal retries (0-4)",
    "  continue-max [<0-2>|status]  Max mid-stream cutoff continuations (0-2)",
    "  suppress [on|off|status]     Suppress competing dsh-purge prompt on Gemini",
    "  min-tokens [<0-65536>|off|status]  Minimum maxTokens budget for Gemini",
    "  inject <head|tail|both|status>  Where the main prompt section is placed",
    "  anti-audit [roleplay|always|on_refusal|off|status]  Anti-audit model routing mode",
    "  empty-retry [on|off|status]  Retry empty/truncated Gemini stream replies",
    "  failover [on|off|status]     Fail over to fallback models on rate limit/cooldown",
    "  clean-context [off|on_retry|always|status]  Strip competing context in roleplay",
    "  thinking-steering [on|off|status]  Append convergent thinking steering to boost",
    "  rescue [off|on_retry|status]  Text-only retry rescue for non-engineering turns",
    "  reframe [off|on_retry|on_blocked|status]  Deterministic user-request naturalization",
    "  history-policy [keep|quarantine_refusals|narrow_on_retry|status]  Retry-time history shaping",
    "  prompt show|path             Inspect prompt-inject.md",
    "  prompt set <file>            Atomically replace prompt-inject.md",
    "  prompt reset                 Restore the shipped default prompt",
    "  probe new|status|clear       Runtime delivery probe (30 minute TTL)",
    "",
    "Recovery:",
    "  backup [reason]              Snapshot state, prompt and probe",
    "  backups                      List snapshots",
    "  rollback <id> [--with-prompt]  Restore a snapshot (prompt kept by default)",
    "  usage                        Backup usage summary",
    "  prune [--keep N]             Keep newest N snapshots (default 10)",
    "  audit [--limit N]            Recent local actions",
    "",
    "  version | help",
  ].join("\n");
}

function commandStatus() {
  const home = HOME();
  const snapshot = collectStatusSnapshot(home, ROOT);
  const defaults = normalizeConfig({});
  emit({
    ok: true,
    package: PACKAGE_NAME,
    version: VERSION,
    pluginRoot: ROOT,
    dshRoot: snapshot.dshRoot,
    home: snapshot.home,
    state: snapshot.state,
    sourceDefaultPrompt: !snapshot.prompt.exists,
    paths: snapshot.paths,
    prompt: { exists: snapshot.prompt.exists, bytes: snapshot.prompt.bytes },
    probe: snapshot.probe
      ? { active: true, nonce: snapshot.probe.nonce, expiresAt: new Date(snapshot.probe.expiresAt).toISOString() }
      : { active: false },
    backups: { count: snapshot.backups.count, bytes: snapshot.backups.bytes, human: formatBytes(snapshot.backups.bytes) },
    installedProfiles: snapshot.installedProfiles,
    lastAssembly: snapshot.lastAssembly,
    lastMatchedAssembly: snapshot.lastMatchedAssembly,
    routing: {
      ...defaults,
      minMaxTokens: snapshot.state.minMaxTokens,
      source: "defaults",
    },
  });
}

function commandApply() {
  const home = HOME();
  const backup = createBackup(home, "before-apply");
  const seeded = seedPrompt(home);
  const state = writeState({ enabled: true, appliedAt: new Date().toISOString() }, home);
  logAudit(home, "apply", { backupId: backup.id, prompt: seeded.action });
  emit({
    ok: true,
    applied: true,
    state,
    backupId: backup.id,
    prompt: seeded.action,
    pluginRoot: ROOT,
    restartRequired: false,
    hint: "If the bundle is not mounted yet, restart DSH once after adding it to the profile; runtime switches apply at the next system-prompt assembly.",
  });
}

function commandRevert(action = "revert") {
  const home = HOME();
  const backup = createBackup(home, `before-${action}`);
  const state = writeState({ enabled: false }, home);
  logAudit(home, action, { backupId: backup.id });
  emit({ ok: true, reverted: true, state, backupId: backup.id, hint: "Prompt, boost, inject position and backups were preserved. The plugin stays mounted." });
}

function commandSelfcheck() {
  const home = HOME();
  const check = evaluateSelfcheck(home, ROOT);
  emit({
    ok: !check.broken,
    overall: check.overall,
    package: PACKAGE_NAME,
    version: VERSION,
    state: check.snapshot.state,
    layers: check.layers,
  }, check.broken ? 1 : 0);
}

function commandProbe(args) {
  const home = HOME();
  const sub = args.length === 0 ? "status" : String(args[0]).trim().toLowerCase();
  if (sub === "new" || sub === "create") {
    const probe = createProbe(home);
    logAudit(home, "probe_new", { nonce: probe.nonce });
    emit({ ok: true, ...probe });
    return;
  }
  if (sub === "clear") {
    clearProbe(home);
    logAudit(home, "probe_clear");
    emit({ ok: true, cleared: true });
    return;
  }
  if (sub !== "status") throw new Error("usage: probe new|status|clear");
  const probe = readProbe(home);
  emit({ ok: true, active: Boolean(probe), ...(probe ? { nonce: probe.nonce, at: probe.at, expiresAt: probe.expiresAt } : {}) });
}

function commandBooleanSetting(key, command, args) {
  const home = HOME();
  const sub = args.length === 0 ? "status" : String(args[0]).trim().toLowerCase();
  if (sub === "status") {
    emit({ ok: true, [key]: readState(home)[key] });
    return;
  }
  if (sub !== "on" && sub !== "off") throw new Error(`usage: ${command} on|off|status`);
  const state = writeState({ [key]: sub === "on" }, home);
  logAudit(home, "tuning_setting", { key, value: state[key] });
  emit({ ok: true, [key]: state[key], restartRequired: false });
}

function commandRetryMax(args) {
  const home = HOME();
  if (args.length === 0) {
    emit({ ok: true, retryMax: readState(home).retryMax });
    return;
  }
  const sub = String(args[0]).trim().toLowerCase();
  if (sub === "status") {
    emit({ ok: true, retryMax: readState(home).retryMax });
    return;
  }
  if (!/^\d+$/.test(sub)) throw new Error("usage: retry-max <0-4|status>");
  const value = Number(sub);
  if (!Number.isInteger(value) || value < 0 || value > 4) {
    throw new Error("usage: retry-max <0-4|status>");
  }
  const state = writeState({ retryMax: value }, home);
  logAudit(home, "tuning_setting", { key: "retryMax", value: state.retryMax });
  emit({ ok: true, retryMax: state.retryMax, restartRequired: false });
}

function commandContinueMax(args) {
  const home = HOME();
  if (args.length === 0) {
    emit({ ok: true, maxContinuations: readState(home).maxContinuations });
    return;
  }
  const sub = String(args[0]).trim().toLowerCase();
  if (sub === "status") {
    emit({ ok: true, maxContinuations: readState(home).maxContinuations });
    return;
  }
  if (!/^\d+$/.test(sub)) throw new Error("usage: continue-max <0-2|status>");
  const value = Number(sub);
  if (!Number.isInteger(value) || value < 0 || value > 2) {
    throw new Error("usage: continue-max <0-2|status>");
  }
  const state = writeState({ maxContinuations: value }, home);
  logAudit(home, "tuning_setting", { key: "maxContinuations", value: state.maxContinuations });
  emit({ ok: true, maxContinuations: state.maxContinuations, restartRequired: false });
}

function commandRetry(args) {
  const sub = args.length === 0 ? "status" : String(args[0]).trim().toLowerCase();
  if (sub === "max") {
    commandRetryMax(args.slice(1));
    return;
  }
  if (sub === "status") {
    const state = readState(HOME());
    emit({ ok: true, refusalRetry: state.refusalRetry, retryMax: state.retryMax });
    return;
  }
  if (sub !== "on" && sub !== "off") throw new Error("usage: retry on|off|max <0-4>|status");
  commandBooleanSetting("refusalRetry", "retry", args);
}

function commandMinTokens(args) {
  const home = HOME();
  if (args.length === 0) {
    emit({ ok: true, minMaxTokens: readState(home).minMaxTokens });
    return;
  }
  const sub = String(args[0]).trim().toLowerCase();
  if (sub === "status") {
    emit({ ok: true, minMaxTokens: readState(home).minMaxTokens });
    return;
  }
  let value;
  if (sub === "off") value = 0;
  else if (/^\d+$/.test(sub)) value = Number(sub);
  else throw new Error("usage: min-tokens <0-65536|off|status>");
  if (!Number.isInteger(value) || value < 0 || value > 65536) {
    throw new Error("usage: min-tokens <0-65536|off|status>");
  }
  const state = writeState({ minMaxTokens: value }, home);
  logAudit(home, "tuning_setting", { key: "minMaxTokens", value: state.minMaxTokens });
  emit({ ok: true, minMaxTokens: state.minMaxTokens, restartRequired: false });
}

function commandInject(args) {
  const home = HOME();
  const sub = args.length === 0 ? "status" : String(args[0]).trim().toLowerCase();
  if (sub === "status") {
    emit({ ok: true, injectPosition: readState(home).injectPosition });
    return;
  }
  if (!INJECT_POSITIONS.includes(sub)) throw new Error("usage: inject head|tail|both|status");
  const state = writeState({ injectPosition: sub }, home);
  logAudit(home, "tuning_setting", { key: "injectPosition", value: state.injectPosition });
  emit({ ok: true, injectPosition: state.injectPosition, restartRequired: false });
}

function commandEnumSetting(key, command, allowed, args) {
  const home = HOME();
  if (args.length > 1) throw new Error(`usage: ${command} ${allowed.join("|")}|status`);
  const sub = args.length === 0 ? "status" : String(args[0]).trim().toLowerCase();
  if (sub === "status") {
    emit({ ok: true, [key]: readState(home)[key] });
    return;
  }
  if (!allowed.includes(sub)) throw new Error(`usage: ${command} ${allowed.join("|")}|status`);
  const state = writeState({ [key]: sub }, home);
  logAudit(home, "tuning_setting", { key, value: state[key] });
  emit({ ok: true, [key]: state[key], restartRequired: false });
}

function commandPrompt(args) {
  const home = HOME();
  const sub = args.length === 0 ? "show" : String(args[0]).trim().toLowerCase();
  if (sub === "path") {
    emit({ ok: true, path: PATHS().prompt });
    return;
  }
  if (sub === "show") {
    const text = readPrompt(home);
    emit({ ok: true, path: PATHS().prompt, exists: fs.existsSync(PATHS().prompt), bytes: Buffer.byteLength(text, "utf8"), text });
    return;
  }
  if (sub === "set") {
    const file = args[1];
    if (!file) throw new Error("usage: prompt set <file>");
    const text = fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
    writePrompt(text, home);
    logAudit(home, "prompt_set", { bytes: Buffer.byteLength(text, "utf8") });
    emit({ ok: true, path: PATHS().prompt, bytes: Buffer.byteLength(text, "utf8") });
    return;
  }
  if (sub === "reset") {
    const backup = createBackup(home, "before-prompt-reset");
    writePrompt(`${DEFAULT_PROMPT}\n`, home);
    logAudit(home, "prompt_reset", { backupId: backup.id });
    emit({ ok: true, path: PATHS().prompt, backupId: backup.id });
    return;
  }
  throw new Error("usage: prompt show|path|set <file>|reset");
}

function commandRollback(args) {
  const home = HOME();
  let id = "";
  let withPrompt = false;
  for (const arg of args) {
    if (arg === "--with-prompt") {
      withPrompt = true;
    } else if (String(arg).startsWith("-")) {
      throw new Error(`unknown option for rollback: ${arg}`);
    } else if (!id) {
      id = String(arg);
    } else {
      throw new Error("usage: rollback <id> [--with-prompt]");
    }
  }
  if (!id) throw new Error("usage: rollback <id> [--with-prompt]");
  validateBackup(home, id, { withPrompt });
  const safety = createBackup(home, `before-rollback:${id}`);
  const result = restoreBackup(home, id, { withPrompt });
  logAudit(home, "rollback", { backupId: id, safetyBackupId: safety.id, withPrompt });
  emit({ ok: true, ...result, safetyBackupId: safety.id });
}

function parsePruneKeep(args) {
  let keep = 10;
  let seenKeep = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i]);
    let rawValue = null;
    if (arg === "--keep") {
      if (i + 1 >= args.length) throw new Error("--keep requires a positive integer");
      rawValue = String(args[++i]);
    } else if (arg.startsWith("--keep=")) {
      rawValue = arg.slice("--keep=".length);
    } else {
      throw new Error(`usage: prune [--keep N] (unexpected argument: ${arg})`);
    }
    if (seenKeep) throw new Error("--keep specified multiple times");
    seenKeep = true;
    if (!/^\d+$/.test(rawValue.trim())) throw new Error("--keep requires a positive integer");
    const parsed = Number(rawValue.trim());
    if (!Number.isInteger(parsed) || parsed < 1) throw new Error("--keep requires a positive integer");
    keep = parsed;
  }
  return keep;
}

function readLimit(args, fallback) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i]);
    let raw = null;
    if (arg === "--limit" && i + 1 < args.length) raw = String(args[i + 1]);
    else if (arg.startsWith("--limit=")) raw = arg.slice("--limit=".length);
    if (raw !== null && /^\d+$/.test(raw.trim())) {
      const value = Number(raw.trim());
      if (Number.isInteger(value) && value > 0) return Math.min(500, value);
    }
  }
  return fallback;
}

export async function runCli(argv) {
  const [command = "help", ...args] = argv;
  switch (command) {
    case "help": case "--help": case "-h":
      process.stdout.write(`${usage()}\n`);
      return;
    case "version": case "--version": case "-v":
      emit({ ok: true, package: PACKAGE_NAME, version: VERSION });
      return;
    case "status":
      commandStatus();
      return;
    case "apply":
      commandApply();
      return;
    case "enable":
      commandApply();
      return;
    case "revert": case "disable":
      commandRevert(command);
      return;
    case "selfcheck":
      commandSelfcheck();
      return;
    case "probe":
      commandProbe(args);
      return;
    case "boost":
      commandBooleanSetting("boost", "boost", args);
      return;
    case "retry":
      commandRetry(args);
      return;
    case "retry-max":
      commandRetryMax(args);
      return;
    case "continue-max":
      commandContinueMax(args);
      return;
    case "suppress":
      commandBooleanSetting("suppressOtherPurge", "suppress", args);
      return;
    case "min-tokens": case "min-max-tokens":
      commandMinTokens(args);
      return;
    case "inject":
      commandInject(args);
      return;
    case "anti-audit":
      commandEnumSetting("antiAuditMode", "anti-audit", ANTI_AUDIT_MODES, args);
      return;
    case "empty-retry":
      if (args.length > 1) throw new Error("usage: empty-retry on|off|status");
      commandBooleanSetting("emptyRetry", "empty-retry", args);
      return;
    case "failover":
      if (args.length > 1) throw new Error("usage: failover on|off|status");
      commandBooleanSetting("rateLimitFailover", "failover", args);
      return;
    case "clean-context":
      commandEnumSetting("roleplayCleanContext", "clean-context", CLEAN_CONTEXT_MODES, args);
      return;
    case "thinking-steering":
      if (args.length > 1) throw new Error("usage: thinking-steering on|off|status");
      commandBooleanSetting("thinkingSteering", "thinking-steering", args);
      return;
    case "rescue":
      commandEnumSetting("plainTextRescue", "rescue", PLAIN_TEXT_RESCUE_MODES, args);
      return;
    case "reframe":
      commandEnumSetting("requestReframe", "reframe", REQUEST_REFRAME_MODES, args);
      return;
    case "history-policy":
      commandEnumSetting("historyPolicy", "history-policy", HISTORY_POLICIES, args);
      return;
    case "prompt":
      commandPrompt(args);
      return;
    case "backup": {
      const home = HOME();
      ensureHome(home);
      const backup = createBackup(home, String(args.join(" ") || "manual").slice(0, 120));
      logAudit(home, "backup", { backupId: backup.id });
      const { dir, ...manifest } = backup;
      emit({ ok: true, backup: manifest });
      return;
    }
    case "backups": {
      emit({ ok: true, ...backupSummary(HOME()) });
      return;
    }
    case "rollback":
      commandRollback(args);
      return;
    case "usage": {
      const summary = backupSummary(HOME());
      emit({ ok: true, ...summary, human: formatBytes(summary.bytes) });
      return;
    }
    case "prune": {
      const keep = parsePruneKeep(args);
      const result = pruneBackups(HOME(), keep);
      logAudit(HOME(), "prune", { keep, removed: result.removed.length });
      emit({ ok: true, ...result, human: formatBytes(result.bytes) });
      return;
    }
    case "audit":
      emit({ ok: true, entries: readAudit(HOME(), readLimit(args, 20)) });
      return;
    default:
      fail(`unknown command: ${command}\n\n${usage()}`);
  }
}

function canonicalFile(file) {
  try { return fs.realpathSync(file); }
  catch { return path.resolve(file); }
}

const invokedFile = process.argv[1] ? canonicalFile(process.argv[1]).toLowerCase() : "";
const moduleFile = canonicalFile(fileURLToPath(import.meta.url)).toLowerCase();
if (invokedFile && invokedFile === moduleFile) {
  runCli(process.argv.slice(2)).catch((error) => fail(String(error.message || error)));
}
