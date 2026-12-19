import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  VERSION,
  evaluateSelfcheck,
  logAudit,
} from "../lib/core.js";
import {
  createRecoveryRun,
  observeRecoveryRun,
} from "../lib/recovery-telemetry.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(ROOT, "scripts", "recovery-report.mjs");
const dirs = [];
function tempDir(prefix = "dsh-gp-telemetry-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function asyncChunks(values) {
  return (async function* () {
    for (const value of values) yield value;
  })();
}

test("recovery runs correlate retries, failovers and continuations into one privacy-safe terminal row", () => {
  const rows = [];
  const run = createRecoveryRun({
    version: "0.3.3-test",
    provider: "aistudio",
    mode: "roleplay",
    requestedModel: "gemini-4-neon-low",
    startModel: "防外审截断-gemini-4-neon-low",
    switches: { refusalRetry: true, emptyRetry: true, rateLimitFailover: true, maxContinuations: 2 },
    recordFinish: (row) => rows.push(row),
    now: () => "2026-12-19T08:00:00.000Z",
  });
  assert.match(run.runId, /^rec-[a-z0-9]+-[a-f0-9]{10}$/);
  run.noteRetry({ reason: "refusal", toModel: "防外审截断-gemini-4-neon-low" });
  run.noteRetry({ reason: "refusal", toModel: "防外审截断-gemini-4-neon-low" });
  run.noteRetry({ reason: "empty_output", toModel: "gemini-4-neon" });
  run.noteRetry({ reason: "empty_thinking_exhausted", toModel: "gemini-4-neon-low" });
  run.noteFailover({ toModel: "gemini-4-hydrogen-low" });
  run.noteContinue({ model: "gemini-4-hydrogen-low" });
  assert.equal(run.finish({ outcome: "recovered", model: "gemini-4-hydrogen-low", chars: 321, reasoningChars: 77, prompt: "MUST_NOT_LEAK" }), true);
  assert.equal(run.finish({ outcome: "refused" }), false, "only the first terminal outcome is kept");

  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.action, "recovery_run_finish");
  assert.equal(row.runId, run.runId);
  assert.equal(row.outcome, "recovered");
  assert.equal(row.finalModel, "gemini-4-hydrogen-low");
  assert.equal(row.retries, 4);
  assert.deepEqual(row.retryReasons, { refusal: 2, silent: 1, thinking: 1, other: 0 });
  assert.equal(row.failovers, 1);
  assert.equal(row.continuations, 1);
  assert.deepEqual(row.switches, { refusalRetry: true, emptyRetry: true, rateLimitFailover: true, maxContinuations: 2 });
  assert.equal(row.chars, 321);
  assert.equal(row.reasoningChars, 77);
  assert.deepEqual(Object.keys(row).sort(), [
    "action", "at", "attempt", "chars", "continuations", "failovers", "finalModel", "mode", "outcome",
    "provider", "reasoningChars", "requestedModel", "retries", "retryReasons", "runId", "startModel", "switches", "version",
  ]);
  assert.equal(JSON.stringify(row).includes("MUST_NOT_LEAK"), false);
});

test("stream lifecycle records one terminal state for clean, thrown abort and early consumer return", async () => {
  const rows = [];
  const base = () => createRecoveryRun({
    version: VERSION,
    provider: "aistudio",
    requestedModel: "gemini-4-neon-low",
    startModel: "gemini-4-neon-low",
    recordFinish: (row) => rows.push(row),
  });

  const clean = base();
  const cleanSource = (async function* () {
    clean.finish({ outcome: "clean", model: "gemini-4-neon-low", chars: 4 });
    yield { type: "text-delta", text: "正文" };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
  const cleanChunks = [];
  for await (const chunk of observeRecoveryRun(cleanSource, clean)) cleanChunks.push(chunk);
  assert.equal(cleanChunks.length, 2);
  assert.deepEqual(rows.map((row) => row.outcome), ["clean"]);

  const aborted = base();
  const abortSource = (async function* () {
    yield { type: "text-delta", text: "半段" };
    throw Object.assign(new Error("aborted by caller"), { name: "AbortError" });
  })();
  await assert.rejects(async () => {
    for await (const _chunk of observeRecoveryRun(abortSource, aborted)) { /* drain */ }
  }, /aborted by caller/);
  assert.equal(rows.at(-1).outcome, "aborted");
  assert.equal(rows.filter((row) => row.runId === aborted.runId).length, 1);

  const cancelled = base();
  const source = (async function* () {
    yield { type: "text-delta", text: "先给一段" };
    yield { type: "text-delta", text: "不会消费到这里" };
  })();
  const iterator = observeRecoveryRun(source, cancelled)[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.equal(first.value.text, "先给一段");
  await iterator.return();
  assert.equal(rows.at(-1).outcome, "cancelled");
  assert.equal(rows.filter((row) => row.runId === cancelled.runId).length, 1);
});

test("recovery report aggregates only matching terminal rows and keeps overlapping triggers explicit", () => {
  const home = tempDir();
  const add = (outcome, extra = {}) => logAudit(home, "recovery_run_finish", {
    runId: `rec-${Math.random().toString(36).slice(2)}`,
    version: "0.3.3",
    provider: "aistudio",
    mode: "roleplay",
    outcome,
    retries: 0,
    retryReasons: { refusal: 0, silent: 0, thinking: 0, other: 0 },
    failovers: 0,
    continuations: 0,
    ...extra,
  });
  add("clean");
  add("clean", { mode: "engineering" });
  add("recovered", { retries: 1, retryReasons: { refusal: 1, silent: 0, thinking: 0, other: 0 } });
  add("recovered", { retries: 1, retryReasons: { refusal: 0, silent: 0, thinking: 1, other: 0 }, continuations: 1 });
  add("recovered", { failovers: 1 });
  add("refused", { retries: 2, retryReasons: { refusal: 2, silent: 0, thinking: 0, other: 0 } });
  add("stream_error", { retries: 1, retryReasons: { refusal: 0, silent: 1, thinking: 0, other: 0 } });
  add("aborted");
  add("cancelled");
  add("refused", { version: "0.3.2", retries: 1 });
  logAudit(home, "recovery_run_finish", { version: "0.3.3", mode: "roleplay", outcome: "refused" });
  logAudit(home, "refusal_retry", { runId: "rec-no-terminal", reason: "refusal" });

  const result = spawnSync(process.execPath, [REPORT, "--json", "--version", "0.3.3", "--home", home], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.totalRuns, 9);
  assert.equal(report.clean, 2);
  assert.equal(report.recovered, 3);
  assert.equal(report.failed, 2);
  assert.equal(report.aborted, 1);
  assert.equal(report.cancelled, 1);
  assert.equal(report.incomplete, 0);
  assert.equal(report.recoveryAttempted, 5);
  assert.deepEqual(report.recoveredByTrigger, { refusal: 1, silent: 0, thinking: 1, failover: 1, continuation: 1 });
  assert.equal(report.cleanRatePct, 22.2);
  assert.equal(report.effectiveVisibleRatePct, 55.6);
  assert.equal(report.outcomes.refused, 1);
  assert.equal(report.byMode.engineering.total, 1);
  assert.match(report.note, /not that an independent judge accepted/);

  const text = spawnSync(process.execPath, [REPORT, "--version", "0.3.3", "--home", home], { encoding: "utf8" });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /有终态的运行 9/);
});

test("selfcheck does not certify the current version with only an older Gemini match record", () => {
  const home = tempDir();
  fs.mkdirSync(home, { recursive: true });
  const matched = {
    at: new Date().toISOString(),
    provider: "aistudio",
    model: "gemini-3.8-flash-low",
    conversationId: "",
    configured: true,
    active: true,
    matchReason: "matched",
    promptBytes: 8192,
    boost: true,
    probe: false,
    injectPosition: "head",
    version: "0.3.1",
  };
  fs.writeFileSync(path.join(home, "last-assembly.json"), JSON.stringify({ ...matched, lastMatchedAssembly: matched }));
  const stale = evaluateSelfcheck(home, ROOT).layers.find((layer) => layer.id === "runtime_delivery");
  assert.equal(stale.state, "pending");
  assert.match(stale.detail, /来自 v0\.3\.1/);
  assert.match(stale.detail, new RegExp(`当前 v${VERSION.replace(/\./g, "\\.")} 尚无 Gemini 命中证据`));

  fs.writeFileSync(path.join(home, "last-assembly.json"), JSON.stringify({ ...matched, version: VERSION, lastMatchedAssembly: { ...matched, version: VERSION } }));
  const current = evaluateSelfcheck(home, ROOT).layers.find((layer) => layer.id === "runtime_delivery");
  assert.equal(current.state, "ok");
  assert.match(current.detail, /最近一次命中 Gemini/);
});
