import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const testsDir = dirname(fileURLToPath(import.meta.url));
const prototypeRoot = resolve(testsDir, "..");
const projectDir = join(prototypeRoot, "project");
const read = (name) => readFileSync(join(projectDir, name), "utf8");

test("M014 documents the editor-provided support runtime", () => {
  const readme = read("README.md");
  assert.match(readme, /support\.js/);
  assert.match(readme, /DCLogic/);
  assert.match(readme, /编辑器/);
  assert.match(readme, /替换|注入/);
  for (const file of readdirSync(projectDir).filter((name) => name.endsWith(".dc.html"))) {
    assert.ok(read(file).includes('<script src="./support.js"></script>'), file);
  }
});

test("M015 main content flexes instead of using fixed dimensions", () => {
  const main = read("Main.dc.html");
  assert.doesNotMatch(main, /width:\s*1186px|height:\s*760px/);
  assert.match(main, /<div style="flex:1;min-width:0;display:flex;min-height:0">/);
});

test("M016 BaseURL is complete and uses URL input semantics", () => {
  const model = read("SettingsModel.dc.html");
  const input = model.match(/<input[^>]*aria-label="BaseURL"[^>]*>/)?.[0];
  assert.ok(input);
  assert.match(input, /type="url"/);
  assert.match(input, /value="https:\/\/api\.stepfun\.com\/step_plan\/v1"/);
  assert.doesNotMatch(model, /value="https:\/\/api\.stepfun\.com\/step_plan\."/);
});

test("M022 Quorum model copy matches the isolated hub provider", () => {
  const quorum = read("SettingsQuorum.dc.html");
  assert.match(quorum, /step-5-preview/);
  assert.match(quorum, /--provider hub/);
  assert.match(quorum, />hub<\/span>/);
  assert.doesNotMatch(quorum, /留给 pi 自身配置|anthropic\/claude-sonnet-4-5|（空）/);
});

test("M023 MCP example contains no plaintext token and warns about sharing", () => {
  const agent = read("AgentContainer.dc.html");
  const token = agent.match(/AGENT_HUB_TOKEN:&nbsp;"([^"]*)"/)?.[1];
  assert.equal(token, "…");
  assert.match(agent, /不要提交或共享/);
});

test("M024 save feedback says the prototype does not persist", () => {
  const quorum = read("SettingsQuorum.dc.html");
  assert.match(quorum, /未写入 hub\.json/);
  assert.match(quorum, /演示保存（不写入）/);
  assert.doesNotMatch(quorum, /已保存 · hub\.json 已热更新/);
});
