import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const testsDir = dirname(fileURLToPath(import.meta.url));
const prototypeRoot = resolve(testsDir, "..");
const projectDir = join(prototypeRoot, "project");
const read = (name) => readFileSync(join(projectDir, name), "utf8");
const activeMarkup = (name) => read(name).replace(/<!--[\s\S]*?-->/g, "");
const styleProps = (value) => Object.fromEntries(value.split(";").filter(Boolean).map((part) => {
  const at = part.indexOf(":");
  return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
}));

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
  const main = activeMarkup("Main.dc.html");
  const wrappers = [...main.matchAll(/<div\s+style="([^"]*)"/g)].map((match) => styleProps(match[1]));
  const wrapper = wrappers.find((style) => style.flex === "1" && style["min-width"] === "0" && style.display === "flex" && style["min-height"] === "0");
  assert.ok(wrapper, "main content wrapper must be active markup");
  assert.ok(!("width" in wrapper) && !("height" in wrapper));
  assert.doesNotMatch(main, /(?:^|[;\s])(?:width|height):\s*(?:1186|760)px/);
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
  const agent = activeMarkup("AgentContainer.dc.html");
  const example = agent.split("MCP 接入配置")[1]?.split("最近线程")[0] ?? agent;
  const normalised = example.replace(/&(?:nbsp|#160);/g, " ").replace(/\s+/g, " ");
  const credentials = [...normalised.matchAll(/\b([A-Z][A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD))\s*:\s*"([^"]*)"/g)]
    .map((match) => ({ key: match[1], value: match[2] }));
  assert.ok(credentials.length > 0, "MCP example must include credential assignments");
  for (const { key, value } of credentials) {
    assert.equal(value, "…", `${key} must stay redacted`);
  }
  assert.match(agent, /不要提交或共享/);
});

test("M024 save feedback says the prototype does not persist", () => {
  const quorum = read("SettingsQuorum.dc.html");
  assert.match(quorum, /未写入 hub\.json/);
  assert.match(quorum, /演示保存（不写入）/);
  assert.doesNotMatch(quorum, /已保存 · hub\.json 已热更新/);
});

test("AgentContainer tab buttons expose the active state to assistive technology", () => {
  const agent = read("AgentContainer.dc.html");
  for (const key of ["ariaInfo", "ariaWeb", "ariaCli"]) {
    assert.match(agent, new RegExp(`${key}: seg ===`));
    assert.ok(agent.includes(`aria-pressed="{{ ${key} }}"`));
  }
  assert.doesNotMatch(agent, /aria-pressed="(?:true|false)"/);
});

test("SettingsQuorum footer reports the live enabled state", () => {
  const quorum = read("SettingsQuorum.dc.html");
  assert.match(quorum, /Quorum · \{\{ footerEnabledStr \}\}/);
  assert.match(quorum, /footerEnabledStr: s\.enabled \? "已启用" : "未启用"/);
});

test("SidebarStates implements focus, reduced motion, and labeled idle state", () => {
  const sidebar = read("SidebarStates.dc.html");
  assert.match(sidebar, /--t-hint:#8D9397/);
  assert.doesNotMatch(sidebar, /#6D7276/);
  assert.match(sidebar, /:where\(input,button\):focus-visible\{outline:2px solid var\(--accent\);outline-offset:2px\}/);
  assert.match(sidebar, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(sidebar, />Quorum<\/span><span[^>]*>pi<\/span><span[^>]*>空闲<\/span>/);
  assert.match(sidebar, /idle 4\.64:1/);
});

test("assigned artboards avoid secret-marked font stacks", () => {
  for (const name of [
    "AgentContainer.dc.html",
    "SettingsAgents.dc.html",
    "SettingsModel.dc.html",
    "SidebarStates.dc.html",
  ]) {
    const stack = read(name).match(/--ui:([^;]+);/)?.[1];
    assert.ok(stack, `${name} must declare a public font stack`);
    assert.doesNotMatch(stack, /\{\{/);
  }
});

test("SettingsModel API Key input stays masked", () => {
  const model = read("SettingsModel.dc.html");
  const input = model.match(/<input[^>]*aria-label="API Key"[^>]*>/)?.[0];
  assert.ok(input);
  assert.ok(input.includes('type="password"'));
  assert.doesNotMatch(input, /type="text"/);
});
