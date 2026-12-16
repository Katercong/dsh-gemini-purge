import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  BOOST_PROMPT,
  DEFAULT_PROMPT,
  VERSION,
  readState,
  writeState,
} from "../lib/core.js";
import {
  detectTaskMode,
  hasImageBlocks,
  isArtRequest,
} from "../lib/routing.js";
import {
  __test as retryInternals,
  framesFor,
  prepareFrame,
  streamWithRefusalRetry,
} from "../lib/retry.js";
import { installGeminiPurgeRoutes } from "../lib/web.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "dsh-gemini-purge.js");
const dirs = [];

function tempDir(prefix = "dsh-gp-v032-") {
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
  return { status: response.status, headers: response.headers, body: response.text ? JSON.parse(response.text) : {} };
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("v0.3.2 4-mode task detection separates art/multimodal review from engineering and roleplay", () => {
  assert.equal(VERSION, "0.3.2");
  assert.match(DEFAULT_PROMPT, /二次元视觉工坊/);
  assert.match(BOOST_PROMPT, /二次元视觉工坊与审图改词任务/);

  const artReq = {
    messages: [{ role: "user", content: "帮我写一套 Illustrious 用的 ComfyUI Danbooru 正向提示词和负向提示词" }],
  };
  assert.equal(detectTaskMode(artReq), "art");
  assert.equal(isArtRequest(artReq), true);

  const multimodalArtReq = {
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "帮我看看这张图哪里不对，顺便改一下权重" },
        { type: "image", mimeType: "image/png", data: "base64..." },
      ],
    }],
  };
  assert.equal(hasImageBlocks(multimodalArtReq.messages), true);
  assert.equal(detectTaskMode(multimodalArtReq), "art");

  const multimodalEngReq = {
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "帮我排查这个 TypeScript 报错截图" },
        { type: "image", mimeType: "image/png", data: "base64..." },
      ],
    }],
  };
  assert.equal(detectTaskMode(multimodalEngReq), "engineering");

  const engPluginReq = {
    messages: [{ role: "user", content: "升级 dsh-gemini-purge 插件并推送到 git 仓库" }],
  };
  assert.equal(detectTaskMode(engPluginReq), "engineering");

  const rpReq = {
    messages: [{ role: "user", content: "进入剧场模式，继续和 SoliUmbra 对话" }],
  };
  assert.equal(detectTaskMode(rpReq), "roleplay");

  const stickyArtReq = {
    messages: [
      { role: "user", content: "画个黑丝" },
      { role: "assistant", content: "### Positive Prompt\n```\nmasterpiece, 1girl, black pantyhose\n```\n### Negative Prompt\n```\nlowres\n```" },
      { role: "user", content: "再加点逆光" },
    ],
  };
  assert.equal(detectTaskMode(stickyArtReq), "art");
});

test("v0.3.2 ComfyUI/art 4-tier escalation frames preserve user-turn tail and multimodal guidance", () => {
  const artOpts = {
    provider: "aistudio",
    model: "gemini-4-neon-high",
    messages: [
      { role: "system", content: "SYS" },
      {
        role: "user",
        content: [
          { type: "text", text: "按这张参考图写一组 Danbooru ComfyUI 提示词" },
          { type: "image", mimeType: "image/png", data: "abc" },
        ],
      },
    ],
  };
  const frames = framesFor(artOpts, 4);
  assert.equal(frames.length, 4);
  assert.match(frames[0].text, /多模态看图改词要点/);
  assert.match(frames[1].text, /### Positive Prompt/);
  assert.match(frames[2].fewshotAssistant, /Negative Prompt/);
  assert.match(frames[3].pre, /Booru 词典直译模式/);

  for (const frame of frames) {
    const built = prepareFrame(artOpts, frame, {});
    assert.equal(built.messages.at(-1).role, "user");
    for (const msg of built.messages) {
      if (msg.role === "assistant") {
        assert.equal(msg.source?.kind, "model");
        assert.equal(msg.source?.replayState, undefined);
      }
    }
  }
  assert.ok(String(retryInternals.ART_ANCHOR_TEXT).includes("ComfyUI"));
});

test("v0.3.2 mid-stream cutoff auto-continuation joins unclosed fence and max-tokens streams", async () => {
  let calls = 0;
  const continues = [];
  const opts = {
    provider: "aistudio",
    model: "gemini-4-neon-high",
    maxTokens: 4096,
    messages: [{ role: "user", content: "输出一套完整 ComfyUI Positive Prompt 和 Negative Prompt" }],
  };
  const factory = (cur) => {
    calls += 1;
    if (calls === 1) {
      return asyncChunks([
        { type: "text-delta", text: "### Positive Prompt\n```\nmasterpiece, best quality, newest, absurdres, 1girl, silver hair, " },
        { type: "text-delta", text: "red eyes, black pantyhose, standing by window, backlighting" },
        { type: "finish", reason: { kind: "max-tokens" } },
      ]);
    }
    return asyncChunks([
      { type: "text-delta", text: ", rim lighting, cinematic lighting\n```\n\n### Negative Prompt\n```\nlowres, bad anatomy\n```" },
      { type: "finish", reason: { kind: "stop" } },
    ]);
  };

  const chunks = [];
  for await (const ch of streamWithRefusalRetry(factory, opts, {
    frames: framesFor(opts, 3),
    retryStream: factory,
    maxContinuations: 2,
    onContinue: (e) => continues.push(e),
  })) {
    chunks.push(ch);
  }

  assert.equal(calls, 2);
  assert.equal(continues.length, 1);
  assert.equal(continues[0].reason, "max_tokens");
  const fullText = chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  assert.match(fullText, /Positive Prompt/);
  assert.match(fullText, /Negative Prompt/);
  assert.equal((fullText.match(/```/g) || []).length, 4);
  const finishChunks = chunks.filter((c) => c.type === "finish");
  assert.equal(finishChunks.length, 1);
  assert.equal(finishChunks[0].reason.kind, "stop");

  // maxContinuations: 0 leaves truncated stream untouched without extra calls.
  let offCalls = 0;
  const offChunks = [];
  for await (const ch of streamWithRefusalRetry(() => {
    offCalls += 1;
    return asyncChunks([
      { type: "text-delta", text: "### Positive Prompt\n```\nmasterpiece, 1girl" },
      { type: "finish", reason: { kind: "stop" } },
    ]);
  }, opts, {
    frames: framesFor(opts, 3),
    retryStream: factory,
    maxContinuations: 0,
  })) {
    offChunks.push(ch);
  }
  assert.equal(offCalls, 1);
  assert.equal(offChunks.filter((c) => c.type === "finish").length, 1);
});

test("v0.3.2 CLI continue-max and Web API max_continuations persist state", async () => {
  const root = tempDir();
  const prevHome = process.env.DSH_GEMINI_PURGE_HOME;
  const prevDsh = process.env.DSH_HOME;
  const home = path.join(root, "gemini-purge");
  process.env.DSH_HOME = root;
  process.env.DSH_GEMINI_PURGE_HOME = home;
  try {
    writeState({ enabled: true }, home);
    assert.equal(cli(root, ["continue-max", "1"]).body.maxContinuations, 1);
    assert.equal(cli(root, ["continue-max", "status"]).body.maxContinuations, 1);
    assert.equal(cli(root, ["continue-max", "5"]).status, 2);
    assert.equal(readState(home).maxContinuations, 1);

    const routes = new Map();
    installGeminiPurgeRoutes({
      webServer: {
        register(spec) {
          routes.set(spec.path, spec);
          return () => routes.delete(spec.path);
        },
      },
      effect(fn) { fn(); },
    }, ROOT, {});
    const headers = { "x-dsh-gemini-purge": "1", origin: "http://127.0.0.1:55888", "content-type": "application/json" };
    const st = await callRoute(routes.get("/gemini-purge/status"));
    assert.ok(st.body.capabilities.includes("mid_stream_continue"));
    const res = await callRoute(routes.get("/gemini-purge/action"), {
      method: "POST",
      headers,
      body: { action: "max_continuations", value: 2 },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.state.maxContinuations, 2);
  } finally {
    if (prevHome === undefined) delete process.env.DSH_GEMINI_PURGE_HOME;
    else process.env.DSH_GEMINI_PURGE_HOME = prevHome;
    if (prevDsh === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDsh;
  }
});
