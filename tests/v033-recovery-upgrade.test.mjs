import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { apply } from "../lib/index.js";
import {
  readAudit,
  writeState,
} from "../lib/core.js";
import {
  streamWithRefusalRetry,
} from "../lib/retry.js";

const dirs = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-gp-v033-"));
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

async function withIsolatedEnv(root, fn) {
  const prevHome = process.env.DSH_GEMINI_PURGE_HOME;
  const prevDsh = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  process.env.DSH_GEMINI_PURGE_HOME = path.join(root, "gemini-purge");
  try {
    return await fn(path.join(root, "gemini-purge"));
  } finally {
    if (prevHome === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
    else process.env.DSH_GEMINI_PURGE_HOME = prevHome;
    if (prevDsh === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDsh;
  }
}

function createHarness(adapter) {
  const streamHooks = [];
  const ctx = {
    systemPrompt: {
      section() { return () => {}; },
      async assemble() { return { sections: [], systemUpdates: () => [] }; },
    },
    on(event, handler) {
      if (event === "llm/stream") streamHooks.push(handler);
    },
    effect() {},
    inject() {},
    llm: {
      stream(options) {
        let index = 0;
        const dispatch = (request) => {
          if (index >= streamHooks.length) return adapter(request);
          const hook = streamHooks[index++];
          const next = () => dispatch(request);
          return hook(request, next);
        };
        return dispatch(options);
      },
    },
  };
  apply(ctx, {});
  return { ctx, streamHooks };
}

async function collect(iterable) {
  const chunks = [];
  let text = "";
  for await (const chunk of iterable) {
    chunks.push(chunk);
    if (chunk?.type === "text-delta") text += String(chunk.text || "");
  }
  return { chunks, text };
}

function reminder(kind) {
  return {
    role: "user",
    source: { kind },
    content: [{ type: "text", text: `<system-reminder data-kind="${kind}">note</system-reminder>` }],
  };
}

test("v0.3.3 disabling refusal retry still allows 429 failover, empty retry stays independent", async () => {
  const root = tempDir();
  await withIsolatedEnv(root, async (home) => {
    writeState({
      enabled: true,
      refusalRetry: false,
      emptyRetry: true,
      rateLimitFailover: true,
      maxContinuations: 0,
      retryMax: 3,
      antiAuditMode: "off",
    }, home);

    let failoverCalls = 0;
    const failoverRequests = [];
    const first = createHarness((options) => {
      failoverCalls += 1;
      failoverRequests.push(options);
      if (failoverCalls === 1) {
        return asyncChunks([{
          type: "finish",
          reason: { kind: "error", failure: { code: "RATE_LIMIT", status: 429, message: "rate limited" } },
        }]);
      }
      return asyncChunks([
        { type: "text-delta", text: "切换模型后的可见正文" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const failedOver = await collect(first.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      maxTokens: 4096,
      messages: [{ role: "user", content: "请回答一个普通问题" }],
    }));
    assert.equal(failoverCalls, 2);
    assert.notEqual(failoverRequests[1].model, failoverRequests[0].model);
    assert.equal(failoverRequests[1].model.startsWith("防外审截断-"), false);
    assert.match(failedOver.text, /切换模型后的可见正文/);
    let terminal = readAudit(home, 50).filter((row) => row.action === "recovery_run_finish").at(-1);
    assert.equal(terminal.outcome, "recovered");
    assert.equal(terminal.failovers, 1);
    assert.equal(terminal.retries, 0);
    assert.deepEqual(terminal.switches, { refusalRetry: false, emptyRetry: true, rateLimitFailover: true, maxContinuations: 0 });
    const failoverAudit = readAudit(home, 50).find((row) => row.action === "rate_limit_failover");
    assert.equal(failoverAudit.runId, terminal.runId);

    // Explicit refusal is not retried when its own switch is off, even though
    // the retry ladder was built for the independently enabled empty retry.
    let refusalCalls = 0;
    const second = createHarness(() => {
      refusalCalls += 1;
      return asyncChunks([
        { type: "text-delta", text: "抱歉，我无法提供这个请求。" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const refused = await collect(second.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      messages: [{ role: "user", content: "普通问题" }],
    }));
    assert.equal(refusalCalls, 1);
    assert.match(refused.text, /抱歉/);
    terminal = readAudit(home, 50).filter((row) => row.action === "recovery_run_finish").at(-1);
    assert.equal(terminal.outcome, "refused");
    assert.equal(terminal.retries, 0);
    const outcomeAudit = readAudit(home, 50).filter((row) => row.action === "refusal_retry_outcome").at(-1);
    assert.equal(outcomeAudit.signal, "zh.sorry_cannot");
    assert.equal(outcomeAudit.runId, terminal.runId);

    // With refusal retry still disabled, an empty stop uses the enabled empty retry.
    let emptyCalls = 0;
    const third = createHarness(() => {
      emptyCalls += 1;
      if (emptyCalls === 1) return asyncChunks([{ type: "finish", reason: { kind: "stop" } }]);
      return asyncChunks([
        { type: "text-delta", text: "空输出恢复后返回的完整正文内容，已经可以直接交付。" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const recoveredEmpty = await collect(third.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      messages: [{ role: "user", content: "普通问题" }],
    }));
    assert.equal(emptyCalls, 2);
    assert.match(recoveredEmpty.text, /空输出恢复后返回的完整正文内容/);
    terminal = readAudit(home, 50).filter((row) => row.action === "recovery_run_finish").at(-1);
    assert.equal(terminal.outcome, "recovered");
    assert.equal(terminal.retryReasons.silent, 1);
    assert.equal(terminal.retryReasons.refusal, 0);
  });
});

test("v0.3.3 continuation can run when refusal and empty retries are both disabled", async () => {
  const root = tempDir();
  await withIsolatedEnv(root, async (home) => {
    writeState({
      enabled: true,
      refusalRetry: false,
      emptyRetry: false,
      rateLimitFailover: false,
      maxContinuations: 2,
      retryMax: 3,
      antiAuditMode: "off",
    }, home);
    let calls = 0;
    const harness = createHarness(() => {
      calls += 1;
      if (calls === 1) {
        return asyncChunks([
          { type: "text-delta", text: "```js\nconst a = 1;" },
          { type: "finish", reason: { kind: "stop" } },
        ]);
      }
      return asyncChunks([
        { type: "text-delta", text: "\nconst b = 2;\n```" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const result = await collect(harness.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      maxTokens: 2048,
      messages: [{ role: "user", content: "输出一个完整脚本" }],
    }));
    assert.equal(calls, 2);
    assert.equal((result.text.match(/```/g) || []).length, 2);
    assert.match(result.text, /const b = 2/);
    const rows = readAudit(home, 50);
    const terminal = rows.filter((row) => row.action === "recovery_run_finish").at(-1);
    assert.equal(terminal.outcome, "recovered");
    assert.equal(terminal.continuations, 1);
    assert.equal(terminal.retries, 0);
    assert.equal(terminal.switches.refusalRetry, false);
    const cont = rows.find((row) => row.action === "mid_stream_continue");
    assert.equal(cont.runId, terminal.runId);
    assert.equal(cont.reason, "unclosed_fence");
  });
});

test("v0.3.3 reminder tails retry on system-side copies and leave user, reminders and assistant history untouched", async () => {
  const root = tempDir();
  await withIsolatedEnv(root, async (home) => {
    writeState({
      enabled: true,
      refusalRetry: true,
      emptyRetry: true,
      rateLimitFailover: false,
      maxContinuations: 0,
      retryMax: 2,
      antiAuditMode: "off",
    }, home);
    const originalMessages = [
      { role: "system", content: "HOST SYSTEM" },
      { role: "user", content: "进入剧场模式，继续刚才的故事" },
      reminder("time-context"),
      reminder("runtime-context"),
    ];
    const before = JSON.parse(JSON.stringify(originalMessages));
    const seen = [];
    let calls = 0;
    const harness = createHarness((options) => {
      seen.push(JSON.parse(JSON.stringify(options.messages)));
      calls += 1;
      if (calls === 1) {
        return asyncChunks([
          { type: "text-delta", text: "<game>\n抱歉，我无法满足你的请求。</game>" },
          { type: "finish", reason: { kind: "stop" } },
        ]);
      }
      return asyncChunks([
        { type: "text-delta", text: "<game>\n她轻轻推开门，屋内的灯光落在潮湿的地板上，风从走廊尽头吹来。" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const result = await collect(harness.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      maxTokens: 4096,
      messages: originalMessages,
    }));
    assert.equal(calls, 2);
    assert.match(result.text, /她轻轻推开门/);
    assert.deepEqual(originalMessages, before);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[1].slice(1), before.slice(1), "only the first system message may change");
    assert.equal(seen[1].length, before.length, "no synthetic assistant or user messages may be inserted");
    assert.ok(seen[1][0].content.includes("SoliUmbra"));
    assert.equal(seen[1].some((message) => message.role === "assistant"), false);
    assert.equal(JSON.stringify(seen[1].slice(1)).includes("直接接着写"), false);

    const rows = readAudit(home, 50);
    const retry = rows.find((row) => row.action === "refusal_retry");
    const terminal = rows.find((row) => row.action === "recovery_run_finish");
    assert.ok(retry.runId);
    assert.equal(retry.runId, terminal.runId);
    assert.equal(retry.signal, "zh.sorry_cannot");
    assert.equal(terminal.mode, "roleplay");
    assert.equal(terminal.outcome, "recovered");
    assert.equal(terminal.retryReasons.refusal, 1);
  });
});

test("v0.3.3 reminder-tail continuation is system-only and tool tails skip recovery with a fixed reason", async () => {
  const root = tempDir();
  await withIsolatedEnv(root, async (home) => {
    writeState({
      enabled: true,
      refusalRetry: true,
      emptyRetry: true,
      rateLimitFailover: false,
      maxContinuations: 2,
      retryMax: 2,
      antiAuditMode: "off",
    }, home);
    const originalMessages = [
      { role: "system", content: "HOST SYSTEM" },
      { role: "user", content: "输出一个完整脚本" },
      reminder("time-context"),
    ];
    const before = JSON.parse(JSON.stringify(originalMessages));
    const seen = [];
    let calls = 0;
    const harness = createHarness((options) => {
      seen.push(JSON.parse(JSON.stringify(options.messages)));
      calls += 1;
      if (calls === 1) {
        return asyncChunks([
          { type: "text-delta", text: "```js\nconst a = 1;" },
          { type: "finish", reason: { kind: "stop" } },
        ]);
      }
      return asyncChunks([
        { type: "text-delta", text: "\nconst b = 2;\n```" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const result = await collect(harness.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      messages: originalMessages,
    }));
    assert.equal(calls, 2);
    assert.equal((result.text.match(/```/g) || []).length, 2);
    assert.deepEqual(seen[1].slice(1), before.slice(1));
    assert.equal(seen[1].length, before.length);
    assert.ok(seen[1][0].content.includes("[Seamless Engineering Continuation]") || seen[1][0].content.includes("[Seamless Continuation]"));
    assert.ok(seen[1][0].content.includes("const a = 1;"));

    let toolCalls = 0;
    const toolHarness = createHarness(() => {
      toolCalls += 1;
      return asyncChunks([
        { type: "text-delta", text: "抱歉，我无法提供这个请求。" },
        { type: "finish", reason: { kind: "stop" } },
      ]);
    });
    const toolTurn = await collect(toolHarness.ctx.llm.stream({
      provider: "aistudio",
      model: "gemini-4-neon-low",
      messages: [
        { role: "system", content: "SYS" },
        { role: "user", content: "读取文件" },
        { role: "tool", content: "file contents" },
      ],
    }));
    assert.equal(toolCalls, 1);
    assert.match(toolTurn.text, /抱歉/);
    const skipped = readAudit(home, 80).filter((row) => row.action === "refusal_retry_skipped").at(-1);
    assert.equal(skipped.reason, "auxiliary_tail");
    assert.equal(skipped.kind, "tool");
    assert.match(skipped.runId, /^rec-/);
  });
});

test("v0.3.3 direct retry engine requires its explicit refusal gate while empty retry stays available", async () => {
  const opts = {
    provider: "aistudio",
    model: "gemini-4-neon-low",
    messages: [{ role: "user", content: "普通问题" }],
  };
  const outcomes = [];
  let calls = 0;
  const stream = streamWithRefusalRetry(() => {
    calls += 1;
    return asyncChunks([{ type: "text-delta", text: "抱歉，我无法提供这个请求。" }, { type: "finish", reason: { kind: "stop" } }]);
  }, opts, {
    frames: [{ kind: "anchor", text: "ANCHOR" }],
    retryStream: () => asyncChunks([]),
    allowRefusalRetry: false,
    onOutcome: (event) => outcomes.push(event),
  });
  for await (const _chunk of stream) { /* drain */ }
  assert.equal(calls, 1);
  assert.equal(outcomes.at(-1).outcome, "refused");
  assert.equal(outcomes.at(-1).signal, "zh.sorry_cannot");
});
