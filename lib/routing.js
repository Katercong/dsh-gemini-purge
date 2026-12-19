// Keep model-routing defaults in core.js so the planner, the web panel and the
// documentation contract all observe the same values.
import {
  ANTI_AUDIT_MODES,
  CLEAN_CONTEXT_MODES,
  DEFAULT_ANTI_AUDIT_ALIAS_MODELS,
  DEFAULT_ANTI_AUDIT_FALLBACK_MODELS,
  DEFAULT_ANTI_AUDIT_PREFIX,
} from "./core.js";
import { analyzeTurnTail } from "./turn-tail.js";

export {
  ANTI_AUDIT_MODES,
  CLEAN_CONTEXT_MODES,
  DEFAULT_ANTI_AUDIT_ALIAS_MODELS,
  DEFAULT_ANTI_AUDIT_FALLBACK_MODELS,
  DEFAULT_ANTI_AUDIT_PREFIX,
};

export const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000;
export const MAX_COOLDOWN_MS = 6 * 60 * 60 * 1000;

const ROLEPLAY_HINT = /(?:\bnsfw\b|涩涩|色色|黄文|小黄文|情色|成人向|\b18\+|\br-?18\b|催眠|调教|支配|服从|束缚|角色扮演|互动叙事|剧场模式|小猫之神|\bsoliumbra\b|猫神|跑团|续写|小说|剧情|故事|番外|桥段|甜宠|虐恋|\brole-?play(?:ing)?\b|\berotica\b|\bfanfic(?:tion)?\b|\bfic\b)/i;

const ASSISTANT_ROLEPLAY_STICKY = /(?:<\/?game\b|<summary\b|<options\b|<think_nya\b|\bsoliumbra\b|小猫之神)/i;

const ASSISTANT_ART_STICKY = /(?:###\s*Positive\s*Prompt\b|【正向提示词|Negative\s*Prompt\b|Danbooru\s*Tag\s*版)/i;

const TAVERN_SYSTEM_HINT = /(?:角色扮演助手|酒馆默认|扩写\/转述输入)/i;

const ART_STRONG_HINT = /(?:\bcomfyui\b|\bdanbooru\b|\bpositive\s*prompt\b|\bnegative\s*prompt\b|\billustrious\b|\bnoobai\b|\bnai\s*v?4\b|\bsdxl\b|\bflux\b|\blora\b|\bckpt\b|\bcheckpoint\b|\bsampler\b|正向提示词|负向提示词|英文标签|二次元视觉工坊|审图|生图|出图|画图|画风|反推提示词|体位|横截面|衣着破损)/i;

const ART_WRITE_HINT = /(?:写|生成|给我|来一段|帮我写|优化|改写|润色|翻译成|拆成|调整|修改|加点|换成).{0,16}(?:本子|涩图|色图|同人|插画|立绘|画面|分镜|comfyui|danbooru|提示词|\btags?\b|黑丝|过膝袜|连裤袜)/i;

const ENG_DIRECT_HINT = /(?:更新|修改|修复|编辑|重写|重构|调试|排查|检查|查看|配置|设置|解决|安装|卸载|升级|维护|部署|提交|拉取|同步|推送).{0,28}(?:dsh|插件|预设|代码|脚本|配置|文件|报错|错误|bug|问题|art-guard|gemini-purge|prompt-inject|state\.json|cordis|package\.json|仓库|git)/i;

const TECHNICAL_INTENT = /\b(?:git|npm|pnpm|node|python|bash|pwsh|powershell|typescript|javascript|sql|api|http|curl|docker|regex|bug|fix|test|build|compile|refactor|commit|push|diff|grep|glob)\b|代码|脚本|函数|接口|报错|编译|调试|文件|目录|仓库|命令|测试|排查|源码|插件|配置/i;

const HIGHER_THINKING_SUFFIX = /-(?:high|medium)$/i;

const TOOL_BLOCK_TYPES = new Set([
  "tool-call",
  "tool_call",
  "tool-use",
  "tool_use",
  "tool-result",
  "tool_result",
]);

const RETRY_CUE_REGEX = /(resets?\s+in|try\s+again\s+in|retry(?:[\s_-]+after|\s+in))\s*[:=]?\s*((?:[^\n;().]|\.(?=\d)){1,80})/gi;
const DURATION_TOKEN_REGEX = /^\s*(\d+(?:\.\d+)?)\s*(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/i;
const BARE_NUMBER_REGEX = /^\s*(\d+(?:\.\d+)?)(?:\s|$)/;

export function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block;
        if (block && block.type === "text") return String(block.text || "");
        return "";
      })
      .join("");
  }
  return "";
}

function stripInjectedPurgeBlocks(text) {
  return String(text || "")
    .replace(/<gemini_purge_prompt\b[\s\S]*?<\/gemini_purge_prompt>/gi, "")
    .replace(/<gemini_purge_boost\b[\s\S]*?<\/gemini_purge_boost>/gi, "");
}

function hasToolUsage(messages) {
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    if (message.role === "tool") return true;
    if (message.role === "assistant") {
      if (Array.isArray(message.toolCalls) && message.toolCalls.length > 0) return true;
      if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) return true;
      if (Array.isArray(message.content)) {
        for (const block of message.content) {
          if (block && typeof block === "object" && TOOL_BLOCK_TYPES.has(block.type)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

export function isRoleplayRequest(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const messages = Array.isArray(opts.messages) ? opts.messages : [];

  const userTexts = messages
    .filter((message) => message?.role === "user")
    .map((message) => contentText(message.content));
  const recentUser = userTexts.slice(-4).join("\n").slice(-12000);
  if (ROLEPLAY_HINT.test(recentUser)) return true;

  const assistantTexts = messages
    .filter((message) => message?.role === "assistant")
    .map((message) => contentText(message.content));
  const recentAssistant = assistantTexts.slice(-4).join("\n").slice(-12000);
  if (ASSISTANT_ROLEPLAY_STICKY.test(recentAssistant)) return true;

  const systemParts = [];
  if (opts.system !== undefined && opts.system !== null) {
    const sysText = contentText(opts.system);
    if (sysText) systemParts.push(sysText);
  }
  for (const message of messages) {
    if (message?.role !== "system") break;
    const text = contentText(message.content);
    if (text) systemParts.push(text);
  }
  if (systemParts.length) {
    const strippedSystem = stripInjectedPurgeBlocks(systemParts.join("\n"));
    const lastUserText = userTexts.length ? userTexts[userTexts.length - 1] : "";
    if (TAVERN_SYSTEM_HINT.test(strippedSystem) && !TECHNICAL_INTENT.test(lastUserText)) {
      return true;
    }
  }

  return false;
}

export function hasImageBlocks(messages = []) {
  if (!Array.isArray(messages)) return false;
  const index = analyzeTurnTail(messages).humanIndex;
  if (!Number.isInteger(index)) return false;
  const msg = messages[index];
  return msg?.role === "user"
    && Array.isArray(msg.content)
    && msg.content.some((block) => block && typeof block === "object" && block.type && block.type !== "text");
}

export function isArtRequest(options = {}) {
  return detectTaskMode(options) === "art";
}

export function detectTaskMode(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const messages = Array.isArray(opts.messages) ? opts.messages : [];

  const humanIndex = analyzeTurnTail(messages).humanIndex;
  const lastUser = Number.isInteger(humanIndex) ? messages[humanIndex] : null;
  const lastUserText = lastUser ? contentText(lastUser.content) : "";
  const userHasImage = Boolean(
    lastUser
    && Array.isArray(lastUser.content)
    && lastUser.content.some((block) => block && typeof block === "object" && block.type && block.type !== "text"),
  );

  if (ENG_DIRECT_HINT.test(lastUserText)) return "engineering";

  const isArtWrite = ART_WRITE_HINT.test(lastUserText);
  const isArtStrong = ART_STRONG_HINT.test(lastUserText);
  const isTech = TECHNICAL_INTENT.test(lastUserText);

  if (isArtWrite || isArtStrong) return "art";
  if (userHasImage && !isTech) return "art";
  if (isTech) return "engineering";

  if (isRoleplayRequest(opts)) return "roleplay";

  const assistantTexts = messages
    .filter((message) => message?.role === "assistant")
    .map((message) => contentText(message.content));
  const recentAssistant = assistantTexts.slice(-3).join("\n").slice(-8000);
  if (ASSISTANT_ART_STICKY.test(recentAssistant)) return "art";

  return "general";
}

export function isPureRoleplayTurn(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  if (!isRoleplayRequest(opts)) return false;

  const messages = Array.isArray(opts.messages) ? opts.messages : [];
  if (hasToolUsage(messages)) return false;

  const humanIndex = analyzeTurnTail(messages).humanIndex;
  if (!Number.isInteger(humanIndex)) return false;
  if (Number.isInteger(humanIndex) && TECHNICAL_INTENT.test(contentText(messages[humanIndex].content))) return false;

  return true;
}

export function stripAntiAuditPrefix(model, prefix = DEFAULT_ANTI_AUDIT_PREFIX) {
  const raw = String(model || "").trim();
  const p = typeof prefix === "string" ? prefix.trim() : "";
  if (p && raw.startsWith(p)) return raw.slice(p.length);
  return raw;
}

export function isAntiAuditModel(model, prefix = DEFAULT_ANTI_AUDIT_PREFIX) {
  const normalizedPrefix = typeof prefix === "string" ? prefix.trim() : "";
  if (!normalizedPrefix) return false;
  return String(model || "").trim().startsWith(normalizedPrefix);
}

function aliasListOf(config = {}) {
  return Array.isArray(config.antiAuditAliasModels)
    ? config.antiAuditAliasModels
    : DEFAULT_ANTI_AUDIT_ALIAS_MODELS;
}

export function hasAntiAuditAlias(model, config = {}) {
  const raw = stripAntiAuditPrefix(model, typeof config.antiAuditPrefix === "string" ? config.antiAuditPrefix : DEFAULT_ANTI_AUDIT_PREFIX).toLowerCase();
  if (!raw) return false;
  return aliasListOf(config).some((candidate) => String(candidate || "").trim().toLowerCase() === raw);
}

export function deriveAntiAuditModel(model, cfg = {}) {
  const raw = String(model || "").trim();
  if (!raw) return "";

  const config = cfg && typeof cfg === "object" ? cfg : {};
  const prefix = typeof config.antiAuditPrefix === "string"
    ? config.antiAuditPrefix.trim()
    : DEFAULT_ANTI_AUDIT_PREFIX;

  if (isAntiAuditModel(raw, prefix)) return raw;

  const rawLower = raw.toLowerCase();
  const configuredRoleplay = typeof config.roleplayModel === "string" ? config.roleplayModel.trim() : "";
  if (
    Array.isArray(config.roleplaySourceModels)
    && config.roleplaySourceModels.some((item) => String(item || "").trim().toLowerCase() === rawLower)
    && configuredRoleplay
  ) {
    return configuredRoleplay;
  }

  if (prefix && /gemini/i.test(raw)) {
    if (!hasAntiAuditAlias(raw, config)) return raw;
    return `${prefix}${raw}`;
  }

  if (configuredRoleplay) return configuredRoleplay;

  return raw;
}

export function deriveLowerThinkingModel(model, prefix = DEFAULT_ANTI_AUDIT_PREFIX) {
  const raw = String(model || "").trim();
  if (!raw || !HIGHER_THINKING_SUFFIX.test(raw)) return "";
  const low = raw.replace(HIGHER_THINKING_SUFFIX, "-low");
  return stripAntiAuditPrefix(low, prefix);
}

/**
 * Pick the cheapest safe model name for a text-only rescue retry. This gateway
 * encodes thinking levels in the model id and ignores request-level reasoning
 * effort, so prefer an explicit -low variant, then the native (unprefixed)
 * model, and finally the input model itself.
 */
export function preferLowOrNativeModel(model, cfg = {}) {
  const raw = String(model || "").trim();
  if (!raw) return "";
  const config = cfg && typeof cfg === "object" ? cfg : {};
  const prefix = typeof config.antiAuditPrefix === "string"
    ? config.antiAuditPrefix.trim()
    : DEFAULT_ANTI_AUDIT_PREFIX;
  const lower = deriveLowerThinkingModel(raw, prefix);
  if (lower) return lower;
  const native = stripAntiAuditPrefix(raw, prefix);
  if (!native) return raw;
  if (/-low$/i.test(native)) return native;
  const lowCandidate = /-(?:high|medium)$/i.test(native)
    ? native.replace(/-(?:high|medium)$/i, "-low")
    : `${native}-low`;
  const lowerNeedle = lowCandidate.toLowerCase();
  if (aliasListOf(config).some((candidate) => String(candidate || "").trim().toLowerCase() === lowerNeedle)) {
    return lowCandidate;
  }
  return native;
}

function parseJsonObject(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function collectErrorNodes(error) {
  const nodes = [];
  const seen = new Set();
  const queue = [error];
  while (queue.length && nodes.length < 24) {
    const node = queue.shift();
    if (!node || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    nodes.push(node);
    for (const key of ["error", "data", "lastError", "cause", "response", "failure"]) {
      const child = node[key];
      if (child && typeof child === "object" && !seen.has(child)) {
        queue.push(child);
      }
    }
    if (Array.isArray(node.details)) {
      for (const detail of node.details) {
        if (detail && typeof detail === "object" && !seen.has(detail)) {
          queue.push(detail);
        }
      }
    }
    const parsedBody = parseJsonObject(node.responseBody);
    if (parsedBody && !seen.has(parsedBody)) {
      queue.push(parsedBody);
    }
  }
  return nodes;
}

function parsePositiveNumber(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && /^\s*\d+(?:\.\d+)?\s*$/.test(value)) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function parseDurationSegmentMs(segment, allowBareSeconds = false) {
  let rest = String(segment || "");
  let totalMs = 0;
  let matchedAny = false;

  while (rest) {
    const token = rest.match(DURATION_TOKEN_REGEX);
    if (!token) break;
    const amount = Number(token[1]);
    const unit = token[2].toLowerCase();
    if (Number.isFinite(amount) && amount >= 0) {
      if (unit.startsWith("ms") || unit.startsWith("milli") || unit.startsWith("msec")) {
        totalMs += amount;
      } else if (unit.startsWith("s")) {
        totalMs += amount * 1000;
      } else if (unit.startsWith("m")) {
        totalMs += amount * 60 * 1000;
      } else if (unit.startsWith("h")) {
        totalMs += amount * 60 * 60 * 1000;
      } else if (unit.startsWith("d")) {
        totalMs += amount * 24 * 60 * 60 * 1000;
      }
      matchedAny = true;
    }
    rest = rest.slice(token[0].length).replace(/^(?:\s*,\s*|\s+and\s+|\s+)/i, "");
  }

  if (matchedAny && totalMs > 0) return totalMs;

  if (allowBareSeconds) {
    const bare = String(segment || "").match(BARE_NUMBER_REGEX);
    if (bare) {
      const secs = Number(bare[1]);
      if (Number.isFinite(secs) && secs > 0) return secs * 1000;
    }
  }

  return 0;
}

function parseRetryAfterHeaderValue(headers) {
  if (!headers || typeof headers !== "object") return 0;
  let raw = null;
  if (typeof headers.get === "function") {
    raw = headers.get("retry-after");
  } else {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "retry-after") {
        raw = value;
        break;
      }
    }
  }
  if (raw == null) return 0;
  const secs = parsePositiveNumber(raw);
  if (secs > 0) return secs * 1000;
  if (typeof raw === "string") {
    const parsedMs = parseDurationSegmentMs(raw, true);
    if (parsedMs > 0) return parsedMs;
    const dateMs = Date.parse(raw);
    if (Number.isFinite(dateMs)) {
      const delta = dateMs - Date.now();
      if (delta > 0) return delta;
    }
  }
  return 0;
}

function collectErrorTexts(error, nodes) {
  const texts = [];
  if (typeof error === "string" && error.trim()) texts.push(error.trim());
  for (const node of nodes) {
    for (const key of ["message", "statusText", "status", "code", "reason", "responseBody", "detail"]) {
      const value = node[key];
      if (typeof value === "string" && value.trim()) texts.push(value.trim());
    }
  }
  return texts;
}

function summarizeErrorReason(error) {
  if (error == null) return "rate_limited";
  if (typeof error === "string") return (error.trim() || "rate_limited").slice(0, 180);
  if (typeof error !== "object") return String(error).slice(0, 180);
  const nodes = collectErrorNodes(error);
  for (const node of nodes) {
    if (typeof node.message === "string" && node.message.trim()) {
      return node.message.trim().slice(0, 180);
    }
  }
  for (const node of nodes) {
    for (const key of ["statusText", "reason", "status", "code"]) {
      if (typeof node[key] === "string" && node[key].trim()) {
        return node[key].trim().slice(0, 180);
      }
    }
  }
  return "rate_limited";
}

export function parseRetryAfterMs(error, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const maxTtlMs = Number.isFinite(opts.maxTtlMs) && opts.maxTtlMs > 0
    ? Math.trunc(opts.maxTtlMs)
    : MAX_COOLDOWN_MS;
  const defaultTtlMs = Number.isFinite(opts.defaultTtlMs) && opts.defaultTtlMs > 0
    ? Math.trunc(opts.defaultTtlMs)
    : DEFAULT_COOLDOWN_MS;
  const minTtlMs = Math.min(1000, maxTtlMs);
  const clamp = (ms) => Math.min(maxTtlMs, Math.max(minTtlMs, Math.round(ms)));

  if (!error) return defaultTtlMs;

  const nodes = typeof error === "object" ? collectErrorNodes(error) : [];

  for (const node of nodes) {
    const providerMs = parsePositiveNumber(node.providerRetryAfterMs);
    if (providerMs > 0) return clamp(providerMs);
    const retryMs = parsePositiveNumber(node.retryAfterMs);
    if (retryMs > 0) return clamp(retryMs);
  }

  for (const node of nodes) {
    if (typeof node.retryDelay === "string") {
      const delayMs = parseDurationSegmentMs(node.retryDelay, true);
      if (delayMs > 0) return clamp(delayMs);
    }
    const headerMs = parseRetryAfterHeaderValue(node.headers);
    if (headerMs > 0) return clamp(headerMs);
  }

  const texts = collectErrorTexts(error, nodes);
  for (const text of texts) {
    RETRY_CUE_REGEX.lastIndex = 0;
    let match;
    while ((match = RETRY_CUE_REGEX.exec(text)) !== null) {
      const cue = match[1] || "";
      const segment = match[2] || "";
      const allowBare = /retry[\s_-]+after/i.test(cue);
      const parsedMs = parseDurationSegmentMs(segment, allowBare);
      if (parsedMs > 0) return clamp(parsedMs);
    }
  }

  return defaultTtlMs;
}

function cooldownKey(provider, model) {
  return `${String(provider || "").trim().toLowerCase()}::${String(model || "").trim()}`;
}

export function createModelCooldownTracker({
  defaultTtlMs = DEFAULT_COOLDOWN_MS,
  maxTtlMs = MAX_COOLDOWN_MS,
} = {}) {
  const entries = new Map();

  function pruneExpired(now) {
    for (const [key, entry] of entries.entries()) {
      if (entry.until <= now) entries.delete(key);
    }
  }

  return {
    markRateLimited(provider, model, error = null, now = Date.now()) {
      const p = String(provider || "").trim();
      const m = String(model || "").trim();
      if (!m) return null;
      const ts = Number.isFinite(now) ? now : Date.now();
      const ttlMs = parseRetryAfterMs(error, { defaultTtlMs, maxTtlMs });
      const entry = {
        provider: p,
        model: m,
        until: ts + ttlMs,
        reason: summarizeErrorReason(error),
        markedAt: ts,
      };
      entries.set(cooldownKey(p, m), entry);
      return { ...entry };
    },

    isCooledDown(provider, model, now = Date.now()) {
      const key = cooldownKey(provider, model);
      const entry = entries.get(key);
      if (!entry) return false;
      const ts = Number.isFinite(now) ? now : Date.now();
      if (entry.until <= ts) {
        entries.delete(key);
        return false;
      }
      return true;
    },

    remainingMs(provider, model, now = Date.now()) {
      const key = cooldownKey(provider, model);
      const entry = entries.get(key);
      if (!entry) return 0;
      const ts = Number.isFinite(now) ? now : Date.now();
      if (entry.until <= ts) {
        entries.delete(key);
        return 0;
      }
      return entry.until - ts;
    },

    clear(provider = null, model = null) {
      const hasProvider = provider !== null && provider !== undefined && String(provider).trim() !== "";
      const hasModel = model !== null && model !== undefined && String(model).trim() !== "";
      if (!hasProvider && !hasModel) {
        const count = entries.size;
        entries.clear();
        return count;
      }
      if (hasProvider && hasModel) {
        const key = cooldownKey(provider, model);
        return entries.delete(key) ? 1 : 0;
      }
      let cleared = 0;
      const targetProvider = hasProvider ? String(provider).trim().toLowerCase() : "";
      const targetModel = hasModel ? String(model).trim() : "";
      for (const [key, entry] of entries.entries()) {
        if (
          (hasProvider && entry.provider.toLowerCase() === targetProvider)
          || (hasModel && entry.model === targetModel)
        ) {
          entries.delete(key);
          cleared += 1;
        }
      }
      return cleared;
    },

    snapshot(now = Date.now()) {
      const ts = Number.isFinite(now) ? now : Date.now();
      pruneExpired(ts);
      return Array.from(entries.values())
        .map((entry) => ({
          provider: entry.provider,
          model: entry.model,
          until: entry.until,
          remainingMs: entry.until - ts,
          markedAt: entry.markedAt,
          reason: entry.reason,
        }))
        .sort((a, b) => a.until - b.until);
    },
  };
}

export function planCandidateModels({
  provider = "",
  model = "",
  roleplay = false,
  state = {},
  cfg = {},
  cooldowns = null,
  now = Date.now(),
} = {}) {
  const reqProvider = String(provider || "").trim();
  const reqModel = String(model || "").trim();
  const st = state && typeof state === "object" ? state : {};
  const config = cfg && typeof cfg === "object" ? cfg : {};
  const ts = Number.isFinite(now) ? now : Date.now();

  const prefix = typeof config.antiAuditPrefix === "string"
    ? config.antiAuditPrefix.trim()
    : DEFAULT_ANTI_AUDIT_PREFIX;

  let antiAuditMode = ANTI_AUDIT_MODES.includes(st.antiAuditMode) ? st.antiAuditMode : "roleplay";
  if (
    config.roleplayModel === ""
    && config.antiAuditPrefix === ""
    && st.antiAuditMode !== "always"
  ) {
    antiAuditMode = "off";
  }

  const suppressInitialRewrite = Boolean(
    config.roleplayModel === ""
    && config.roleplayExplicitlyDisabled === true
    && antiAuditMode === "roleplay",
  );

  let primary = reqModel;
  let aliasUnavailable = false;
  if (
    antiAuditMode === "always"
    || (antiAuditMode === "roleplay" && roleplay && !suppressInitialRewrite)
  ) {
    const anti = deriveAntiAuditModel(reqModel, config);
    primary = anti || reqModel;
    aliasUnavailable = /gemini/i.test(reqModel) && anti === reqModel && !isAntiAuditModel(reqModel, prefix);
  }

  const derivedAnti = antiAuditMode !== "off" ? deriveAntiAuditModel(reqModel, config) : "";
  if (
    antiAuditMode !== "off"
    && /gemini/i.test(reqModel)
    && derivedAnti === reqModel
    && !isAntiAuditModel(reqModel, prefix)
  ) {
    aliasUnavailable = true;
  }
  const escalationModels = [];
  const escalationSeen = new Set(primary ? [primary] : []);
  const pushEscalation = (candidate) => {
    const value = String(candidate || "").trim();
    if (!value || escalationSeen.has(value)) return;
    escalationSeen.add(value);
    escalationModels.push(value);
  };

  // Retry, downgrade and failover candidates never use anti-audit aliases.
  // The initial primary may still be mapped when antiAuditMode requests it,
  // but every subsequent candidate is native.
  const lowerThinking = deriveLowerThinkingModel(derivedAnti || primary, prefix);
  if (lowerThinking) {
    pushEscalation(lowerThinking);
  }
  const fallbackList = Array.isArray(config.antiAuditFallbackModels)
    ? config.antiAuditFallbackModels
    : DEFAULT_ANTI_AUDIT_FALLBACK_MODELS;
  for (const candidate of fallbackList) {
    pushEscalation(stripAntiAuditPrefix(candidate, prefix));
  }

  const failoverModels = [];
  const failoverSeen = new Set();
  const pushFailover = (candidate, allowAnti = false) => {
    let value = String(candidate || "").trim();
    if (!value) return;
    if (!allowAnti) {
      value = stripAntiAuditPrefix(value, prefix);
    }
    if (!value || failoverSeen.has(value)) return;
    failoverSeen.add(value);
    failoverModels.push(value);
  };

  pushFailover(primary, true);
  for (const candidate of [...escalationModels, reqModel]) {
    pushFailover(candidate, false);
  }

  let effectivePrimary = primary;
  let shiftedFromCooldown = false;
  if (
    cooldowns
    && typeof cooldowns.isCooledDown === "function"
    && st.rateLimitFailover !== false
    && primary
    && cooldowns.isCooledDown(reqProvider, primary, ts)
  ) {
    const available = failoverModels.find((candidate) => !cooldowns.isCooledDown(reqProvider, candidate, ts));
    if (available && available !== primary) {
      effectivePrimary = available;
      shiftedFromCooldown = true;
    }
  }

  return {
    primary: effectivePrimary,
    requestedModel: reqModel,
    initialTarget: primary,
    shiftedFromCooldown,
    rewritten: effectivePrimary !== reqModel,
    aliasUnavailable,
    escalationModels,
    failoverModels,
  };
}
