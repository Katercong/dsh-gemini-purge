import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANTI_AUDIT_MODES,
  CLEAN_CONTEXT_MODES,
  DEFAULT_ANTI_AUDIT_FALLBACK_MODELS,
  DEFAULT_ANTI_AUDIT_PREFIX,
  VERSION,
  normalizeConfig,
} from "../lib/core.js";
import * as routing from "../lib/routing.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8");
const pkg = JSON.parse(read("package.json"));
const readme = read("README.md");
const handover = read("docx/HANDOVER.md");
const client = read("client.js");
const cli = read("bin/dsh-gemini-purge.js");
const tick = String.fromCharCode(96);

function testInventory() {
  const files = pkg.scripts.test
    .split(/\s+/)
    .filter((token) => token.startsWith("tests/") && token.endsWith(".test.mjs"));
  return files.map((file) => {
    const count = (read(file).match(/^test\(/gm) || []).length;
    assert.ok(count > 0, `${file} must declare at least one test`);
    return { file, count };
  });
}

test("documentation version and test inventory match the package", () => {
  const inventory = testInventory();
  const total = inventory.reduce((sum, entry) => sum + entry.count, 0);

  assert.equal(pkg.version, VERSION);
  assert.ok(readme.includes(`**当前版本：${tick}v${VERSION}${tick}**`), "README header must state the package version");
  assert.ok(handover.includes(`（v${VERSION}）`), "HANDOVER title must carry the package version");

  assert.ok(readme.includes(`${total}/${total}`), "README must report the actual passing-test total");
  assert.ok(handover.includes(`共 ${total} 项`), "HANDOVER must report the actual test total");
  for (const { file, count } of inventory) {
    const readmeRow = readme.split("\n").find((line) => line.includes(file) && line.includes(`| ${count} |`));
    assert.ok(readmeRow, `README inventory row for ${file} must state ${count}`);
    const handoverRow = handover.split("\n").find((line) => line.includes(file) && line.includes(`${count} 项`));
    assert.ok(handoverRow, `HANDOVER inventory row for ${file} must state ${count}`);
  }

  assert.doesNotMatch(readme, /45\/45|45 项|46 项/);
  assert.doesNotMatch(handover, /45 项|46 项/);
});

test("default model routing has one code source and the docs describe it accurately", () => {
  const expectedFallbacks = [
    "gemini-4-neon-low",
    "gemini-4-neon",
    "gemini-4-neon-high",
    "gemini-4-hydrogen-low",
    "gemini-4-carbon-low",
    "gemini-4-argon-low",
  ];
  const cfg = normalizeConfig({});

  assert.strictEqual(routing.DEFAULT_ANTI_AUDIT_PREFIX, DEFAULT_ANTI_AUDIT_PREFIX);
  assert.strictEqual(routing.DEFAULT_ANTI_AUDIT_FALLBACK_MODELS, DEFAULT_ANTI_AUDIT_FALLBACK_MODELS);
  assert.strictEqual(routing.ANTI_AUDIT_MODES, ANTI_AUDIT_MODES);
  assert.strictEqual(routing.CLEAN_CONTEXT_MODES, CLEAN_CONTEXT_MODES);
  assert.equal(DEFAULT_ANTI_AUDIT_PREFIX, "防外审截断-");
  assert.deepEqual([...DEFAULT_ANTI_AUDIT_FALLBACK_MODELS], expectedFallbacks);
  assert.deepEqual(cfg.antiAuditFallbackModels, expectedFallbacks);
  assert.equal(cfg.roleplayModel, "防外审截断-gemini-4-neon-low");
  assert.equal(cfg.antiAuditPrefix, DEFAULT_ANTI_AUDIT_PREFIX);

  const fallbackBlock = readme.match(/# antiAuditFallbackModels:[\s\S]*?(?=\n\s*# minMaxTokens)/)?.[0] || "";
  for (const model of expectedFallbacks) {
    assert.ok(fallbackBlock.includes(`#   - ${model}`), `README default fallback block must list ${model}`);
    assert.ok(handover.includes(`${tick}${model}${tick}`), `HANDOVER must list ${model}`);
  }
  assert.ok(!fallbackBlock.includes("防外审截断-gemini"), "README fallback defaults must not show prefixed variants");
  assert.ok(readme.includes("初始主目标"), "README must distinguish the initial target from follow-up candidates");
  assert.ok(readme.includes("原生模型"), "README must describe native-model failover");

  assert.ok(client.includes("切换到未冷却的原生备用模型（剥离防外审前缀）"));
  assert.ok(client.includes("通用执行 + 剧场模式 + 二次元视觉工坊"));
  assert.ok(client.includes("仅控制显式与软拒答"), "panel must describe refusal retry as its own switch");
  assert.ok(client.includes("独立于拒答重试"), "panel must state that other recovery capabilities are independent");
  assert.ok(client.includes("recovery_run_finish") && client.includes("refusal_retry_skipped"), "panel must label new audit events");
  assert.ok(client.includes("去重与闭合标签依赖模型遵循续写指令"), "panel must not overpromise deterministic continuation repair");
  assert.ok(!client.includes("切换备用防外审变体"));
  assert.ok(!client.includes("自动无缝续写次数"));
  assert.ok(!client.includes("流恢复总开关"));
  assert.ok(!client.includes("需同时开启"));
  assert.ok(!readme.includes("切换备用防外审变体"));
  assert.ok(!readme.includes("流恢复总开关"));
  assert.ok(!handover.includes("轮换跨家族备用防外审模型"));
  assert.ok(!handover.includes("流恢复总开关"));
});

test("documentation, CLI and panel expose the same continuation and compatibility facts", () => {
  assert.equal(pkg.engines.dsh, ">=0.2.2-rc.1 <0.4.0");
  assert.ok(readme.includes(pkg.engines.dsh), "README must state the package DSH range verbatim");
  assert.ok(handover.includes(pkg.engines.dsh), "HANDOVER must state the package DSH range verbatim");
  assert.ok(readme.includes("continue-max"), "README command reference must include continue-max");
  assert.ok(readme.includes("maxContinuations"), "README state reference must include maxContinuations");
  assert.ok(handover.includes("maxContinuations"), "HANDOVER must document maxContinuations");
  assert.ok(readme.includes("v0.3.3 恢复开关职责"), "README must explain independent recovery switches");
  assert.ok(handover.includes("恢复开关职责（v0.3.3）"), "HANDOVER must record independent switch ownership");
  assert.ok(readme.includes("v0.3.4 请求级优化"), "README must describe v0.3.4 request shaping");
  assert.ok(readme.includes("v0.3.4 请求整形边界"), "README must document request-shaping safety boundaries");
  assert.ok(handover.includes("重试请求整形（v0.3.4"), "HANDOVER must document v0.3.4 retry transforms");
  assert.ok(handover.includes("lib/rewrite.js"), "HANDOVER must list the rewrite module");
  assert.ok(readme.includes("report:recovery") && readme.includes("recovery_run_finish"), "README must document the recovery report and terminal event");
  assert.equal(pkg.scripts["report:recovery"], "node scripts/recovery-report.mjs");
  assert.ok(pkg.files.includes("scripts/recovery-report.mjs"));
  assert.ok(fs.existsSync(path.join(ROOT, "scripts/recovery-report.mjs")));
  assert.ok(cli.includes("continue-max [<0-2>|status]"));
  assert.ok(client.includes('act("max_continuations"'));
  assert.ok(cli.includes("rescue [off|on_retry|status]"));
  assert.ok(cli.includes("reframe [off|on_retry|on_blocked|status]"));
  assert.ok(cli.includes("history-policy [keep|quarantine_refusals|narrow_on_retry|status]"));
  assert.ok(client.includes('act("plain_text_rescue"'));
  assert.ok(client.includes('act("request_reframe"'));
  assert.ok(client.includes('act("history_policy"'));
});
