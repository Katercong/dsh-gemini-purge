// Classify the tail of an LLM request before any recovery code edits it.
// Host reminders and tool/assistant turns must never be treated as the human
// user turn: retries may only add system-side guidance for those shapes.

export const HOST_REMINDER_KINDS = Object.freeze([
  "agent-instructions",
  "runtime-context",
  "skill-catalog",
  "time-context",
]);

const REMINDER_KINDS = new Set(HOST_REMINDER_KINDS);
const EXCLUDED_USER_SOURCES = new Set(["plugin", "skill-invocation"]);
const REMINDER_ENVELOPE_RE = /^<system-reminder\b[^>]*>[\s\S]*<\/system-reminder>$/i;
const AUXILIARY_PREFIX_RE = /^\s*<(?:system-reminder|skill_content)\b/i;
const MULTIMODAL_BLOCK_TYPES = new Set(["image", "file", "attachment", "audio", "video"]);

function singleTextBlock(message) {
  const content = message?.content;
  if (!Array.isArray(content) || content.length !== 1) return null;
  const block = content[0];
  return block?.type === "text" && typeof block.text === "string" ? block.text : null;
}

function plainText(message) {
  if (typeof message?.content === "string") return message.content;
  return singleTextBlock(message);
}

function hasUserSource(message) {
  return message?.role === "user"
    && !EXCLUDED_USER_SOURCES.has(message?.source?.kind)
    && !REMINDER_KINDS.has(message?.source?.kind);
}

function isPlainUser(message) {
  if (!hasUserSource(message)) return false;
  const text = plainText(message);
  return typeof text === "string" && text.trim().length > 0 && !AUXILIARY_PREFIX_RE.test(text);
}

function isMultimodalUser(message) {
  if (!hasUserSource(message) || !Array.isArray(message.content) || message.content.length === 0) return false;
  let hasText = false;
  let hasNonText = false;
  for (const block of message.content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text") {
      if (typeof block.text !== "string" || !block.text.trim()) continue;
      if (!hasText && AUXILIARY_PREFIX_RE.test(block.text)) return false;
      hasText = true;
    } else if (MULTIMODAL_BLOCK_TYPES.has(block.type)) {
      hasNonText = true;
    }
  }
  return hasText && hasNonText;
}

export function isKnownHostReminder(message) {
  if (message?.role !== "user" || !REMINDER_KINDS.has(message?.source?.kind)) return false;
  const text = singleTextBlock(message);
  return typeof text === "string" && REMINDER_ENVELOPE_RE.test(text.trim());
}

function passiveKind(message) {
  if (!message || typeof message !== "object") return "unknown";
  if (message.role === "tool" || message.role === "tool-result") return "tool";
  if (message.role === "assistant") return "assistant";
  if (message.role === "user") {
    if (EXCLUDED_USER_SOURCES.has(message.source?.kind)) return message.source.kind;
    if (REMINDER_KINDS.has(message.source?.kind)) return "malformed-reminder";
    const text = plainText(message);
    if (typeof text === "string" && /^\s*<system-reminder\b/i.test(text)) return "unknown-reminder";
    if (Array.isArray(message.content)) return "structured-user";
    return "unknown-user";
  }
  return "unknown";
}

function result(kind, policy, canContinue, canCleanTools, humanIndex, reminderKinds = []) {
  return {
    kind,
    retryPolicy: policy,
    continuationPolicy: policy === "full" ? "full" : policy === "system_only" && canContinue ? "system_only" : "none",
    canContinue,
    canCleanTools,
    humanIndex,
    reminderKinds,
  };
}

/**
 * @param {unknown} messages
 * @returns {{kind:string,retryPolicy:"full"|"system_only"|"none",continuationPolicy:"full"|"system_only"|"none",canContinue:boolean,canCleanTools:boolean,humanIndex:number|null,reminderKinds:string[]}}
 */
export function analyzeTurnTail(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return result("empty", "none", false, false, null);

  const lastIndex = messages.length - 1;
  const last = messages[lastIndex];
  if (isPlainUser(last)) return result("plain_user", "full", true, true, lastIndex);
  if (isMultimodalUser(last)) return result("multimodal_user", "full", true, true, lastIndex);

  if (isKnownHostReminder(last)) {
    let index = lastIndex;
    const reminderKinds = [];
    while (index >= 0 && isKnownHostReminder(messages[index])) {
      reminderKinds.unshift(messages[index].source.kind);
      index -= 1;
    }
    const human = index >= 0 ? messages[index] : null;
    if (isPlainUser(human) || isMultimodalUser(human)) {
      return result("user_with_reminders", "system_only", true, false, index, reminderKinds);
    }
    return { ...result(passiveKind(human), "none", false, false, null, reminderKinds), reminderOnly: true };
  }

  if (messages.every((message) => message?.role === "system")) {
    return result("system_only", "system_only", false, false, null);
  }
  return result(passiveKind(last), "none", false, false, null);
}

/** Index of the human turn that recovery frames should analyze, if any. */
export function humanUserIndex(messages) {
  return analyzeTurnTail(messages).humanIndex;
}
