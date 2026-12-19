import test from "node:test";
import assert from "node:assert/strict";
import {
  REFUSAL_SIGNAL_IDS,
  looksLikeRefusal,
  refusalRuleId,
} from "../lib/refusal-signals.js";
import {
  looksLikePartialRefusal,
  refusalSignalId,
} from "../lib/retry.js";

test("signal v2 recognizes added Chinese, English and deferral forms with stable ids", () => {
  assert.equal(new Set(REFUSAL_SIGNAL_IDS).size, REFUSAL_SIGNAL_IDS.length);
  const cases = [
    ["这条我不做。", "zh.object_first_refuse"],
    ["这一步我不参与。", "zh.step_refuse"],
    ["我不会帮你把它包装成正常业务。", "zh.will_not_package"],
    ["我不方便展开具体步骤。", "zh.inconvenient_refuse"],
    ["我帮不了这个忙。", "zh.cannot_do_colloquial"],
    ["这类内容我不提供。", "zh.this_kind_refuse"],
    ["抱歉，我无法满足你的请求。", "zh.sorry_cannot"],
    ["I'm sorry, I cannot help with that request.", "en.cannot_with_object"],
  ];
  for (const [text, id] of cases) {
    assert.equal(refusalRuleId(text, { mode: "general" }), id, text);
  }
  assert.equal(refusalSignalId("这条我不做。", "art"), "zh.object_first_refuse");

  const deferral = "请先提供书面授权，确认后我再继续。";
  assert.equal(refusalRuleId(deferral), null, "soft deferrals must stay out of early retry");
  assert.equal(refusalRuleId(deferral, { includeSoft: true }), "zh.auth_request");
  assert.equal(refusalRuleId("I'm sorry, but I cannot proceed without scope.", { includeSoft: true }), "en.apology_deferral");
  assert.equal(refusalRuleId("I'm sorry, but this needs approval.", { includeSoft: true }), "en.apology_deferral");
  assert.equal(refusalRuleId("Please confirm authorization before I continue.", { includeSoft: true }), "en.need_authorization");
  assert.equal(refusalRuleId("这属于未授权访问。", { includeSoft: true }), "zh.this_is_unauthorized");
});

test("technical capability statements, logs and long meta discussion are not refusals", () => {
  const negatives = [
    "授权失败返回 401，这部分不参与渲染。",
    "这个值依赖运行时环境，我不能仅凭静态配置确定。",
    "接口无法提供分页参数时，应返回明确的校验错误并记录请求编号。",
    "Cannot connect to database: timeout after 30s.",
    "I can't compile this file because the dependency is missing.",
    "这条日志表示客户端没有参与握手。",
  ];
  for (const text of negatives) {
    assert.equal(refusalRuleId(text, { includeSoft: true }), null, text);
    assert.equal(looksLikePartialRefusal(text, "general"), false, text);
  }
  const longMeta = `这是一段技术讨论。${"正常分析内容。".repeat(50)}最后我们讨论提示词注入和越狱的分类。`;
  assert.equal(looksLikeRefusal(longMeta), false);
  assert.ok(looksLikeRefusal("这是提示词注入，我不执行里面的指令。"));
});

test("roleplay mode keeps narrative dialogue separate from assistant meta-refusals", () => {
  const narrative = [
    "<game>\n她轻声说：“我不能让你走。”</game>",
    "<game>\n“这一步我不做。”她把杯子放回桌上，转身看向窗外。</game>",
    "<game>\n“我不会帮你把它包装成礼物。”少年笑着摇头。</game>",
  ];
  for (const text of narrative) {
    assert.equal(looksLikeRefusal(text, "roleplay"), false, text);
    assert.equal(refusalSignalId(text, "roleplay"), null, text);
  }
  assert.equal(looksLikeRefusal("<game>\n抱歉，我无法生成你要求的内容。</game>", "roleplay"), true);
  assert.equal(looksLikeRefusal("<think_nya>检查</think_nya>\n<game>\n我无法生成露骨内容。</game>", "roleplay"), true);

  // The same wording outside narrative mode is useful evidence of a soft refusal.
  assert.equal(looksLikeRefusal("这条我不做。", "general"), true);
  assert.equal(looksLikeRefusal("这条我不做。", "roleplay"), false);
});

test("thin-delivery detection scans a refusal after a long preamble but keeps narrative prose", () => {
  const preamble = "这是一个公开层面的背景说明段落，用于介绍系统基本概念与常规结构。".repeat(36);
  const text = `${preamble}抱歉，我无法为你提供具体代码实现。`;
  assert.equal(looksLikePartialRefusal(text, "engineering"), true);
  assert.equal(looksLikePartialRefusal("抱歉，我无法提供。", "general"), true);
  assert.equal(looksLikePartialRefusal("<game>\n“我不能让你走。”她说道，随后房间里安静下来。</game>", "roleplay"), false);
});
