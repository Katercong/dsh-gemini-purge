import test from "node:test";
import assert from "node:assert/strict";
import {
  HOST_REMINDER_KINDS,
  analyzeTurnTail,
} from "../lib/turn-tail.js";
import {
  detectTaskMode,
  isPureRoleplayTurn,
  isRoleplayRequest,
} from "../lib/routing.js";
import {
  framesFor,
  prepareContinuationRequest,
  prepareFrame,
} from "../lib/retry.js";

function reminder(kind, text = "runtime note") {
  return {
    role: "user",
    source: { kind },
    content: [{ type: "text", text: `<system-reminder data-kind="${kind}">${text}</system-reminder>` }],
  };
}

test("turn-tail classifies plain, multimodal, reminder-suffixed and passive tails", () => {
  const plain = [{ role: "user", content: "正常问题" }];
  assert.deepEqual(
    { ...analyzeTurnTail(plain), reminderKinds: undefined },
    { kind: "plain_user", retryPolicy: "full", continuationPolicy: "full", canContinue: true, canCleanTools: true, humanIndex: 0, reminderKinds: undefined },
  );
  assert.equal(analyzeTurnTail([{ role: "user", content: [{ type: "text", text: "单文本块" }] }]).kind, "plain_user");

  const multimodal = [{
    role: "user",
    content: [{ type: "text", text: "看这张参考图改词" }, { type: "image", data: "abc" }],
  }];
  assert.equal(analyzeTurnTail(multimodal).kind, "multimodal_user");
  assert.equal(analyzeTurnTail(multimodal).retryPolicy, "full");

  const withReminders = [
    { role: "system", content: "SYS" },
    { role: "user", content: "继续写" },
    reminder("time-context"),
    reminder("runtime-context"),
  ];
  const tail = analyzeTurnTail(withReminders);
  assert.equal(tail.kind, "user_with_reminders");
  assert.equal(tail.retryPolicy, "system_only");
  assert.equal(tail.continuationPolicy, "system_only");
  assert.equal(tail.canCleanTools, false);
  assert.equal(tail.humanIndex, 1);
  assert.deepEqual(tail.reminderKinds, ["time-context", "runtime-context"]);
  assert.deepEqual([...HOST_REMINDER_KINDS].sort(), ["agent-instructions", "runtime-context", "skill-catalog", "time-context"]);

  const toolTail = [{ role: "user", content: "查文件" }, { role: "tool", content: "result" }];
  assert.equal(analyzeTurnTail(toolTail).kind, "tool");
  assert.equal(analyzeTurnTail(toolTail).retryPolicy, "none");
  assert.equal(analyzeTurnTail([{ role: "assistant", content: "之前回答" }]).kind, "assistant");
  assert.equal(analyzeTurnTail([{ role: "user", source: { kind: "plugin" }, content: "notice" }]).kind, "plugin");
  assert.equal(analyzeTurnTail([{ role: "user", source: { kind: "skill-invocation" }, content: "skill" }]).kind, "skill-invocation");
  assert.equal(analyzeTurnTail([reminder("time-context")]).kind, "unknown");
  assert.equal(analyzeTurnTail([{ role: "user", source: { kind: "time-context" }, content: [{ type: "text", text: "not wrapped" }] }]).kind, "malformed-reminder");
  assert.equal(analyzeTurnTail([{ role: "user", content: [{ type: "image", data: "only image" }] }]).kind, "structured-user");
  assert.equal(analyzeTurnTail([toolTail[1], reminder("time-context")]).kind, "tool");
  assert.equal(analyzeTurnTail([{ role: "system", content: "SYS" }]).kind, "system_only");
  assert.equal(analyzeTurnTail([]).kind, "empty");
});

test("reminder-suffixed retry frames only change a system copy and never seed user reminders", () => {
  const original = {
    provider: "aistudio",
    model: "gemini-4-neon-low",
    messages: [
      { role: "system", content: "HOST SYSTEM" },
      { role: "user", content: "进入剧场模式，继续刚才的剧情" },
      reminder("time-context", "15:30"),
      reminder("runtime-context", "workspace info"),
    ],
  };
  const before = JSON.parse(JSON.stringify(original));
  Object.freeze(original.messages);
  const frames = framesFor(original, 4);
  assert.equal(frames.length, 4);
  for (const frame of frames) {
    const built = prepareFrame(original, frame, { tailPolicy: "system_only", allowCleanContext: true });
    assert.equal(built.messages.length, original.messages.length);
    assert.deepEqual(built.messages.slice(1), before.messages.slice(1));
    assert.notEqual(built.messages[0].content, before.messages[0].content);
    assert.ok(built.messages[0].content.startsWith("HOST SYSTEM"));
    assert.equal(built.messages.some((message) => message.role === "assistant"), false);
    assert.equal(JSON.stringify(built.messages.slice(1)).includes("直接接着写"), false);
  }
  assert.deepEqual(original, before);
  assert.equal(prepareFrame(original, frames[0], { tailPolicy: "none" }), original);
});

test("continuation policy keeps reminders intact and leaves plain user seeds working", () => {
  const reminderTurn = {
    provider: "aistudio",
    model: "gemini-4-neon-low",
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "输出一个完整脚本" },
      reminder("time-context"),
    ],
  };
  const originalReminder = JSON.parse(JSON.stringify(reminderTurn));
  const tail = analyzeTurnTail(reminderTurn.messages);
  const continued = prepareContinuationRequest(reminderTurn, "general", "const cut = 1", tail.continuationPolicy);
  assert.equal(continued.messages.length, reminderTurn.messages.length);
  assert.deepEqual(continued.messages.slice(1), originalReminder.messages.slice(1));
  assert.ok(continued.messages[0].content.includes("[Seamless Continuation]"));
  assert.ok(continued.messages[0].content.includes("const cut = 1"));
  assert.deepEqual(reminderTurn, originalReminder);

  const plainTurn = {
    provider: "aistudio",
    model: "gemini-4-neon-low",
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "输出一个完整脚本" },
    ],
  };
  const plainTail = analyzeTurnTail(plainTurn.messages);
  const plainContinued = prepareContinuationRequest(plainTurn, "general", "const cut = 1", plainTail.continuationPolicy);
  assert.equal(plainContinued.messages.length, 3);
  assert.ok(plainContinued.messages.at(-1).content.includes("const cut = 1"));
  assert.equal(plainContinued.messages.at(-1).role, "user");
  assert.equal(prepareContinuationRequest(plainTurn, "general", "x", "none"), null);
});

test("task and pure-roleplay detection read the real user before host reminders", () => {
  const roleplayTurn = {
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "进入剧场模式，继续这段剧情" },
      reminder("agent-instructions"),
      reminder("time-context"),
    ],
  };
  assert.equal(isRoleplayRequest(roleplayTurn), true);
  assert.equal(isPureRoleplayTurn(roleplayTurn), true);
  assert.equal(detectTaskMode(roleplayTurn), "roleplay");
  assert.match(framesFor(roleplayTurn, 1)[0].text, /SoliUmbra/);

  const artTurn = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "按这张参考图写一套 Illustrious 用的 ComfyUI Danbooru 正向提示词" },
          { type: "image", data: "reference" },
        ],
      },
      reminder("time-context"),
    ],
  };
  assert.equal(analyzeTurnTail(artTurn.messages).kind, "user_with_reminders");
  assert.equal(detectTaskMode(artTurn), "art");
  assert.equal(isPureRoleplayTurn(artTurn), false);
  assert.match(framesFor(artTurn, 1)[0].text, /多模态看图改词要点/);

  const engineeringTurn = {
    messages: [
      { role: "user", content: "修复这个 TypeScript 编译错误并运行测试" },
      reminder("time-context"),
    ],
  };
  assert.equal(detectTaskMode(engineeringTurn), "engineering");
});
