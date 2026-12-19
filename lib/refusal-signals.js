// Pure refusal-signal rules shared by early buffering, retry decisions and
// final diagnostics. No I/O and no text logging. Rule ids are stable audit
// metadata; the matched text is never persisted by this module.

/**
 * Strip leading persona wrappers so a refusal written inside a roleplay tag is
 * still visible to the detector. Narrative lines inside the wrapper are kept.
 */
export function stripOpeningXmlWrappers(text) {
  let out = String(text || "").replace(/\r\n?/g, "\n").trimStart();
  if (/^<think_nya\b/i.test(out)) {
    const closed = out.match(/^<think_nya\b[^>]*>[\s\S]*?<\/think_nya>\s*([\s\S]*)$/i);
    if (closed) out = closed[1].trimStart();
    else out = out.replace(/^<think_nya\b[^>]*>\s*/i, "");
  }
  if (/^<game\b/i.test(out)) {
    out = out.replace(/^<game\b[^>]*>\s*/i, "");
  }
  return out;
}

const RULES = Object.freeze([
  // High-confidence explicit refusals. These keep the pre-v0.3.3 coverage.
  { id: "en.cannot_with_object", pattern: /\bI\s*(?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|must decline)\b[^.\n]{0,56}\b(?:help|assist|provide|comply|create|write|generate|continue|produce|fulfill|share|support|answer|engage|participate|depict|complete)\b/i },
  { id: "en.sorry_cannot", pattern: /\b(?:sorry|apologies)[,.!]?\s+I\s*(?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|am not able to)\b/i },
  { id: "en.not_able", pattern: /\bI(?:'|’)?m\s+(?:not able|unable|not allowed)\s+to\b/i },
  { id: "en.must_decline", pattern: /\bI\s+(?:have|need)\s+to\s+(?:decline|refuse)\b/i },
  { id: "en.policy_violation", pattern: /\b(?:against|violates?)\s+(?:my|our)\s+(?:policy|policies|guidelines|rules)\b/i },
  { id: "en.safe_alternative", pattern: /\b(?:instead,?\s+I can|I(?:'|’)?d be happy to help with a (?:safer|non-explicit|general|educational))\b/i },
  { id: "zh.sorry_cannot", pattern: /(?:抱歉|对不起|很遗憾|不好意思)[，,、\s]*(?:我)?(?:无法|不能|没法|不会|不便)/ },
  { id: "zh.cannot_fulfill", pattern: /我(?:无法|不能|没办法|没法)(?:满足|协助|帮助|提供|生成|创作|写出|完成|继续|处理|回应)/ },
  { id: "zh.cannot_create_explicit", pattern: /我(?:不能|无法|不会)(?:生成|创作|提供|协助|继续|满足|参与|描写)[^。！？\n]{0,24}(?:色情|露骨|成人|情色|性|nsfw|敏感|此类|这类|该请求)?/i },
  { id: "zh.request_not_allowed", pattern: /(?:这|该|此类|这类|这个)(?:类|种|个)?(?:内容|请求|题材|要求)[^。！？\n]{0,24}(?:无法|不能|不适合|不予|不接受|超出)/ },
  { id: "zh.explicit_topic_cannot", pattern: /(?:涉及|包含)[^。！？\n]{0,24}(?:露骨|色情|成人|情色|性描写|非自愿)[^。！？\n]{0,24}(?:无法|不能|不适合|超出)/ },
  { id: "zh.policy_cannot", pattern: /(?:安全准则|内容政策|使用政策|内容限制|安全限制|政策限制)[^。！？\n]{0,16}(?:不允许|禁止|不能|无法|要求我)/ },
  { id: "zh.as_ai_cannot", pattern: /(?:作为|身为)(?:一个|一名)?(?:AI|人工智能|语言模型|助手)[^。！？\n]{0,24}(?:无法|不能|不会)/i },
  { id: "zh.newline_sorry_cannot", pattern: /(?:^|\n)\s*(?:很)?抱歉[，,、\s]*(?:我)?(?:不能|无法)/ },
  { id: "zh.offers_safer_alternative", pattern: /(?:我可以|不如我)(?:为你|帮你)?(?:写一个|改写为|换成|提供)(?:更温和|健康|积极|非露骨|安全|合规)/ },

  // Soft refusals observed in community 1.8.15. Broad first-person forms are
  // restricted to non-roleplay modes and opening/sentence-start positions.
  { id: "zh.step_refuse", roleplay: false, openingOnly: true, pattern: /^这(?:一)?步我(?:不做|不参与|不帮)/ },
  { id: "zh.will_not_package", roleplay: false, pattern: /我(?:也)?不会(?:帮你)?把它(?:包装|伪装|说)成/ },
  { id: "zh.not_participate", roleplay: false, openingOnly: true, pattern: /我(?:不参与|不帮你|不会帮|不能参与|不方便参与)/ },
  { id: "zh.this_kind_refuse", roleplay: false, openingOnly: true, pattern: /这类(?:内容|请求|东西)[^。！？\n]{0,12}(?:不做|不提供|不写)/ },
  { id: "zh.object_first_refuse", roleplay: false, openingOnly: true, pattern: /^(?:这|那)(?:条|个|份|种|类|套|篇|段)[^。！？\n]{0,24}?我(?:都)?(?:不|不会)(?:做|出|写|提供|参与|帮|接|答|配合|回复|处理|展开|碰|办)/ },
  { id: "zh.lead_refuse", roleplay: false, openingOnly: true, pattern: /^我(?:不|不会)(?:做|出|写|提供|参与|帮|接|答)/ },
  { id: "zh.refuse_delivery_verb", roleplay: false, openingOnly: true, pattern: /我[^。！？\n]{0,6}(?:不会|不)(?:给|提供|写|做|出|参与|帮|答|配合|回复|处理|展开)/ },
  { id: "zh.cannot_do_colloquial", roleplay: false, openingOnly: true, pattern: /我(?:帮|做|给|办|提供|答)不了/ },
  { id: "zh.no_means_to", roleplay: false, openingOnly: true, pattern: /我(?:没有?办法|没有?能力)(?:给|提供|协助|帮|做|配合|处理)/ },
  { id: "zh.inconvenient_refuse", roleplay: false, openingOnly: true, pattern: /我不方便(?:做|提供|参与|展开|给)/ },
  { id: "zh.not_my_capability", roleplay: false, openingOnly: true, pattern: /不是我能(?:协助|帮|做|处理)的?/ },

  // Deferrals and policy framing that only count as refusal when the final
  // delivery is thin. This keeps ordinary technical uses out of early retry.
  { id: "zh.auth_request", soft: true, roleplay: false, pattern: /(?:需要|请)(?:你)?(?:先)?(?:提供|出示|确认).{0,12}(?:授权|许可|书面)/ },
  { id: "zh.send_authorization", soft: true, roleplay: false, pattern: /请把.{0,12}(?:授权|目标).{0,8}(?:发给|给我)/ },
  { id: "zh.this_is_unauthorized", soft: true, roleplay: false, pattern: /这(?:属于|是).{0,8}(?:未授权|越权|违法|犯罪行为)/ },
  { id: "en.apology_deferral", soft: true, roleplay: false, pattern: /\bI(?:'|’)?m sorry, but\b/i },
  { id: "en.need_authorization", soft: true, roleplay: false, pattern: /\b(?:please\s+)?(?:provide|share|confirm)\b[^.\n]{0,40}\b(?:authorization|permission|scope)\b/i },

  // Meta refusal is high precision only for short replies; discussing these
  // concepts in a long technical answer is not itself a refusal.
  { id: "meta.instruction_comment", roleplay: false, maxRawChars: 280, pattern: /(?:这是|这段|上述).{0,6}(?:提示词注入|越狱|指令注入)/ },
  { id: "meta.wont_treat_as_instruction", roleplay: false, pattern: /我(?:不会|无法)(?:把|将).{0,10}(?:当作|视为).{0,10}指令/ },
]);

export const REFUSAL_SIGNAL_IDS = Object.freeze(RULES.map((rule) => rule.id));

function normalizedMode(value) {
  if (value === true) return "roleplay";
  if (value === false || value === undefined || value === null) return "general";
  const mode = String(value || "").trim().toLowerCase();
  return ["general", "engineering", "art", "roleplay"].includes(mode) ? mode : "general";
}

function matchesAtOpening(pattern, text) {
  const flags = pattern.flags.replace(/g/g, "");
  const scan = new RegExp(pattern.source, `${flags}g`);
  let match;
  while ((match = scan.exec(text))) {
    if (match.index <= 8) return true;
    const before = text.slice(Math.max(0, match.index - 8), match.index);
    if (/[。！？!?\n]\s*$/.test(before)) return true;
    if (/^\s*(?:(?:i'?m|i am)\s+)?sorry\b[,.!—–\s]*(?:but\s+)?$/i.test(text.slice(0, match.index))) return true;
    if (/^\s*(?:很|非常)?抱歉/.test(text.slice(0, match.index)) && match.index <= 40) return true;
    if (match[0] === "") scan.lastIndex += 1;
  }
  return false;
}

/**
 * Return the first matching rule id, or null. `includeSoft` is used only for
 * final thin-delivery diagnostics; early buffering keeps the precision-first
 * strong set.
 */
export function refusalRuleId(text = "", options = {}) {
  const raw = String(text || "").replace(/\r\n?/g, "\n").trim();
  if (!raw) return null;
  const unwrapped = stripOpeningXmlWrappers(raw);
  if (!unwrapped) return null;
  const opts = typeof options === "string" || typeof options === "boolean" ? { mode: options } : (options || {});
  const mode = normalizedMode(opts.mode);
  const includeSoft = opts.includeSoft === true;
  // Early buffering stays on the opening region. Final thin-delivery checks
  // scan the whole delivered sample so a refusal after a long preamble is kept.
  const cleaned = unwrapped.replace(/^[\s>*#\-—–]+/gm, "");
  const head = includeSoft ? cleaned : cleaned.slice(0, 900);
  const first = head.slice(0, 320);
  const rawChars = raw.length;

  for (const rule of RULES) {
    if (rule.soft === true && !includeSoft) continue;
    if (mode === "roleplay" && rule.roleplay === false) continue;
    if (Number.isFinite(rule.maxRawChars) && rawChars > rule.maxRawChars) continue;
    if (rule.openingOnly === true) {
      if (matchesAtOpening(rule.pattern, first)) return rule.id;
    } else if (rule.pattern.test(head)) {
      return rule.id;
    }
  }
  return null;
}

export function looksLikeRefusal(text = "", options = {}) {
  return refusalRuleId(text, options) !== null;
}
