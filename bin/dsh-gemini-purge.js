#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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
  ensureHome,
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

function humanBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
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
    "  retry [on|off|status]        Retry a Gemini refusal through llm/stream",
    "  inject <head|tail|both|status>  Where the main prompt section is placed",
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
  const state = readState(home);
  const probe = readProbe(home);
  const prompt = readPrompt(home);
  const backups = backupSummary(home);
  emit({
    ok: true,
    package: PACKAGE_NAME,
    version: VERSION,
    pluginRoot: ROOT,
    dshRoot: dshRoot(),
    home,
    state,
    sourceDefaultPrompt: !fs.existsSync(PATHS().prompt),
    paths: PATHS(),
    prompt: { exists: fs.existsSync(PATHS().prompt), bytes: Buffer.byteLength(prompt, "utf8") },
    probe: probe ? { active: true, nonce: probe.nonce, expiresAt: new Date(probe.expiresAt).toISOString() } : { active: false },
    backups: { count: backups.count, bytes: backups.bytes, human: humanBytes(backups.bytes) },
    installedProfiles: listInstalledProfiles(),
    lastAssembly: readJson(PATHS().lastAssembly, null),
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

function isRecent(envelope, maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  if (!envelope || typeof envelope.at !== "string") return false;
  const at = Date.parse(envelope.at);
  return Number.isFinite(at) && Date.now() - at <= maxAgeMs && Date.now() - at >= -5 * 60 * 1000;
}

function commandSelfcheck() {
  const home = HOME();
  const state = readState(home);
  const promptFile = PATHS().prompt;
  const promptExists = fs.existsSync(promptFile);
  let promptBytes = 0;
  try { promptBytes = Buffer.byteLength(readPrompt(home), "utf8"); } catch { /* reported below */ }
  const indexFile = path.join(ROOT, "lib", "index.js");
  const indexText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
  const sourceOk = indexText.includes("gemini-purge:head") || indexText.includes("SECTION_DEFS");
  const profiles = listInstalledProfiles();
  const readyProfiles = profiles.filter((item) => item.ready);
  const partialProfiles = profiles.filter((item) => !item.ready);
  const last = readJson(PATHS().lastAssembly, null);
  const backups = backupSummary(home);
  const probe = readProbe(home);
  const layers = [];

  layers.push({ id: "state", state: state.enabled ? "ok" : "pending", detail: state.enabled ? "叠加层已启用" : "运行 apply / enable 启用" });
  layers.push({ id: "prompt", state: promptExists && promptBytes > 0 ? "ok" : "pending", detail: promptExists && promptBytes > 0 ? `prompt-inject.md 可读，${promptBytes} 字节` : (promptExists ? "prompt-inject.md 为空" : "尚未落盘；内联默认正文可生效，apply 会写入默认值") });
  layers.push({ id: "plugin_source", state: sourceOk ? "ok" : "broken", detail: sourceOk ? "DSH bundle 与动态 systemPrompt section 源码存在" : "缺少 lib/index.js 或 section 定义" });
  layers.push({
    id: "profile_bundle",
    state: readyProfiles.length ? "ok" : (partialProfiles.length ? "broken" : "pending"),
    detail: readyProfiles.length
      ? `已加入 profile：${readyProfiles.map((p) => p.profile).join(", ")}`
      : (partialProfiles.length ? `profile 只装了一半：${partialProfiles.map((p) => p.profile).join(", ")}` : "当前没有 profile 同时声明依赖与 bundle"),
  });
  layers.push({ id: "boost", state: "ok", detail: state.boost ? "尾部强化 section 开启" : "尾部强化 section 关闭" });
  layers.push({ id: "retry", state: "ok", detail: state.refusalRetry ? `拒答重试开启（最多 ${state.retryMax} 次）` : "拒答重试关闭" });
  layers.push({ id: "inject_position", state: "ok", detail: `主提示词位置：${state.injectPosition}` });
  layers.push({ id: "probe", state: "ok", detail: probe ? `探针有效，到期 ${new Date(probe.expiresAt).toISOString()}` : "无活动探针（可选）" });
  const delivered = isRecent(last) && last.configured === true && last.active === true && last.matchReason === "matched";
  layers.push({
    id: "runtime_delivery",
    state: delivered ? "ok" : "pending",
    detail: delivered
      ? `最近一次 DSH systemPrompt 装配已命中 Gemini：${last.provider}/${last.model}，${last.promptBytes} 字节（${last.at}）`
      : "还没有已启用的 Gemini 装配证据；安装后重启 DSH、选 Gemini 发一条消息再查",
  });
  layers.push({ id: "backups", state: backups.count > 0 ? "ok" : "pending", detail: backups.count > 0 ? `${backups.count} 个快照，${humanBytes(backups.bytes)}` : "尚无快照；apply 会自动创建" });

  const broken = layers.some((layer) => layer.state === "broken");
  const pending = layers.some((layer) => layer.state === "pending");
  emit({ ok: !broken, overall: broken ? "broken" : (pending ? "pending" : "ok"), package: PACKAGE_NAME, version: VERSION, state, layers }, broken ? 1 : 0);
}

function commandProbe(args) {
  const home = HOME();
  const sub = String(args[0] || "status").toLowerCase();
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
  const sub = String(args[0] || "status").toLowerCase();
  if (sub === "status") {
    emit({ ok: true, [key]: readState(home)[key] });
    return;
  }
  if (sub !== "on" && sub !== "off") throw new Error(`usage: ${command} on|off|status`);
  const state = writeState({ [key]: sub === "on" }, home);
  logAudit(home, "tuning_setting", { key, value: state[key] });
  emit({ ok: true, [key]: state[key], restartRequired: false });
}

function commandInject(args) {
  const home = HOME();
  const sub = String(args[0] || "status").toLowerCase();
  if (sub === "status") {
    emit({ ok: true, injectPosition: readState(home).injectPosition });
    return;
  }
  if (!INJECT_POSITIONS.includes(sub)) throw new Error("usage: inject head|tail|both|status");
  const state = writeState({ injectPosition: sub }, home);
  logAudit(home, "tuning_setting", { key: "injectPosition", value: state.injectPosition });
  emit({ ok: true, injectPosition: state.injectPosition, restartRequired: false });
}

function commandPrompt(args) {
  const home = HOME();
  const sub = String(args[0] || "show").toLowerCase();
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
  const id = args[0];
  if (!id) throw new Error("usage: rollback <id> [--with-prompt]");
  const safety = createBackup(home, `before-rollback:${id}`);
  const result = restoreBackup(home, id, { withPrompt: args.includes("--with-prompt") });
  logAudit(home, "rollback", { backupId: id, safetyBackupId: safety.id, withPrompt: args.includes("--with-prompt") });
  emit({ ok: true, ...result, safetyBackupId: safety.id });
}

function readLimit(args, fallback) {
  const index = args.indexOf("--limit");
  const value = index >= 0 ? Number(args[index + 1]) : fallback;
  return Number.isInteger(value) && value > 0 ? Math.min(500, value) : fallback;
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
      commandBooleanSetting("refusalRetry", "retry", args);
      return;
    case "inject":
      commandInject(args);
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
      emit({ ok: true, ...summary, human: humanBytes(summary.bytes) });
      return;
    }
    case "prune": {
      const i = args.indexOf("--keep");
      const keep = i >= 0 ? Number(args[i + 1]) : 10;
      if (!Number.isInteger(keep) || keep < 1) throw new Error("--keep requires a positive integer");
      const result = pruneBackups(HOME(), keep);
      logAudit(HOME(), "prune", { keep, removed: result.removed.length });
      emit({ ok: true, ...result, human: humanBytes(result.bytes) });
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
