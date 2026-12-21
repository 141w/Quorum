import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const testsDir = dirname(fileURLToPath(import.meta.url));
const prototypeRoot = resolve(testsDir, "..");
const projectDir = join(prototypeRoot, "project");
const read = (name) => readFileSync(join(projectDir, name), "utf8");
const activeMarkup = (name) => read(name).replace(/<!--[\s\S]*?-->/g, "");
const styleProps = (value) => Object.fromEntries(value.split(";").filter(Boolean).map((part) => {
  const at = part.indexOf(":");
  return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
}));

// 只依赖属性与结构，不依赖属性顺序、实体写法或样式串的空格。
const openTags = (html, name) => {
  const found = [];
  const pattern = new RegExp(`<${name}(?=[\\s>])`, "gi");
  let match;
  while ((match = pattern.exec(html))) {
    let at = match.index + match[0].length;
    let quote = null;
    for (; at < html.length; at += 1) {
      const ch = html[at];
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
    }
    const raw = html.slice(match.index, at + 1);
    const body = raw.slice(match[0].length, -1);
    const attrs = {};
    for (const attr of body.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs[attr[1]] = attr[2] ?? attr[3] ?? attr[4] ?? "";
    }
    found.push({ raw, attrs, index: match.index });
  }
  return found;
};

const cssTokens = (html) => {
  const block = html.match(/:root\{([\s\S]*?)\}/)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
};

const cssRuleBody = (css, selector) => {
  const at = css.indexOf(selector);
  if (at < 0) return null;
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  return open < 0 || close < 0 ? null : css.slice(open + 1, close);
};

const luminance = (hex) => {
  const channels = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};

const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100;
};

// 在 vm 里跑 .dc.html 自带的 DCLogic 组件，替代编辑器运行时。
const mountComponent = (name) => {
  const script = activeMarkup(name).match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, `${name} must ship a DCLogic component script`);
  class DCLogic {
    constructor(props = {}) { this.props = props; }
    setState(patch) {
      this.state = { ...this.state, ...(typeof patch === "function" ? patch(this.state) : patch) };
    }
  }
  const Component = vm.runInContext(`${script}\n;Component`, vm.createContext({ DCLogic }));
  return new Component({});
};

test("M014 documents the editor-provided support runtime", () => {
  const readme = read("README.md");
  assert.match(readme, /support\.js/);
  assert.match(readme, /DCLogic/);
  assert.match(readme, /编辑器/);
  assert.match(readme, /替换|注入/);
  for (const file of readdirSync(projectDir).filter((name) => name.endsWith(".dc.html"))) {
    const support = openTags(activeMarkup(file), "script").filter((tag) => tag.attrs.src);
    assert.deepEqual(support.map((tag) => tag.attrs.src), ["./support.js"], `${file} must load the editor runtime once`);
  }
});

test("M015 main content flexes instead of using fixed dimensions", () => {
  const main = activeMarkup("Main.dc.html");
  const wrappers = openTags(main, "div")
    .filter((tag) => tag.attrs.style)
    .map((tag) => styleProps(tag.attrs.style));
  const wrapper = wrappers.find((style) => style.flex === "1" && style["min-width"] === "0" && style.display === "flex" && style["min-height"] === "0");
  assert.ok(wrapper, "main content wrapper must be active markup");
  assert.ok(!("width" in wrapper) && !("height" in wrapper));
  assert.doesNotMatch(main, /(?:^|[;\s])(?:width|height):\s*(?:1186|760)px/);
});

test("M016 BaseURL is complete and uses URL input semantics", () => {
  const model = read("SettingsModel.dc.html");
  const input = openTags(activeMarkup("SettingsModel.dc.html"), "input").find((tag) => tag.attrs["aria-label"] === "BaseURL");
  assert.ok(input, "BaseURL input must exist");
  assert.equal(input.attrs.type, "url");
  assert.equal(input.attrs.value, "https://api.stepfun.com/step_plan/v1");
  assert.doesNotMatch(model, /value="https:\/\/api\.stepfun\.com\/step_plan\."/);
});

test("M022 Quorum model copy matches the isolated hub provider", () => {
  const quorum = read("SettingsQuorum.dc.html");
  const text = quorum.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /step-5-preview/);
  assert.match(text, /--provider hub/);
  assert.match(text, /\bhub\b/);
  assert.doesNotMatch(quorum, /留给 pi 自身配置|anthropic\/claude-sonnet-4-5|（空）/);
});

test("M023 MCP example contains no plaintext token and warns about sharing", () => {
  const agent = activeMarkup("AgentContainer.dc.html");
  const normalised = agent.replace(/&(?:nbsp|#160);/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const credentials = [...normalised.matchAll(/\b([A-Z][A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD))\s*:\s*"([^"]*)"/g)]
    .map((match) => ({ key: match[1], value: match[2] }));
  assert.ok(credentials.length > 0, "MCP example must include credential assignments");
  for (const { key, value } of credentials) {
    assert.equal(value, "…", `${key} must stay redacted`);
  }
  assert.match(normalised, /不要(?:提交或)?共享/, "page must warn against sharing the token");
});

test("M024 save feedback says the prototype does not persist", () => {
  const quorum = read("SettingsQuorum.dc.html");
  const text = quorum.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /未写入 hub\.json/);
  assert.match(text, /演示保存（不写入）/);
  assert.doesNotMatch(quorum, /已保存 · hub\.json 已热更新/);
});

test("AgentContainer switching drives panels, bindings and aria-pressed", () => {
  const agent = activeMarkup("AgentContainer.dc.html");
  const component = mountComponent("AgentContainer.dc.html");

  const buttons = openTags(agent, "button").filter((tag) => "aria-pressed" in tag.attrs);
  assert.equal(buttons.length, 3, "each Agent 信息 / 网页版 / 命令行 tab is a toggle button");
  for (const tag of buttons) {
    assert.match(tag.attrs["aria-pressed"], /^\{\{\s*\w+\s*\}\}$/, "aria-pressed must come from state");
    assert.match(tag.attrs.onClick, /^\{\{\s*pick\w+\s*\}\}$/);
  }
  assert.doesNotMatch(agent, /aria-pressed="(?:true|false)"/);

  // 初始状态：信息面板可见，另外两个面板不渲染。
  let vals = component.renderVals();
  assert.deepEqual([vals.isInfo, vals.isWeb, vals.isCli], [true, false, false]);
  assert.deepEqual([vals.ariaInfo, vals.ariaWeb, vals.ariaCli], ["true", "false", "false"]);
  assert.notEqual(vals.styleInfo, vals.styleWeb, "the active tab must look different from the inactive ones");
  assert.equal(vals.styleWeb, vals.styleCli, "both inactive tabs share one style");

  // 每个 pick* 只切换自己的面板，并同步 aria-pressed 与样式。
  for (const [pick, key, aria] of [
    ["pickWeb", "isWeb", "ariaWeb"],
    ["pickCli", "isCli", "ariaCli"],
    ["pickInfo", "isInfo", "ariaInfo"],
  ]) {
    vals[pick]();
    vals = component.renderVals();
    assert.equal(vals[key], true, `${pick} must activate its panel`);
    assert.equal(vals[aria], "true", `${pick} must mark its tab pressed`);
    for (const other of ["isInfo", "isWeb", "isCli"].filter((name) => name !== key)) {
      assert.equal(vals[other], false, `${pick} must hide ${other}`);
    }
    for (const other of ["ariaInfo", "ariaWeb", "ariaCli"].filter((name) => name !== aria)) {
      assert.equal(vals[other], "false", `${pick} must clear ${other}`);
    }
  }

  // 面板本身必须挂在对应状态上，否则 aria-pressed 正确但内容不换。
  const guards = openTags(agent, "sc-if").map((tag) => tag.attrs.value);
  assert.deepEqual(guards, ["{{ isInfo }}", "{{ isWeb }}", "{{ isCli }}"]);
});

test("SettingsQuorum footer reports the live enabled state", () => {
  const quorum = activeMarkup("SettingsQuorum.dc.html");
  const footerText = quorum.slice(quorum.lastIndexOf("<footer"));
  assert.match(footerText.replace(/<[^>]+>/g, " "), /Quorum · \{\{\s*footerEnabledStr\s*\}\}/);
  assert.match(quorum, /footerEnabledStr: s\.enabled \? "已启用" : "未启用"/);
});

test("SettingsQuorum 还原 resets the interactive state", () => {
  const quorum = activeMarkup("SettingsQuorum.dc.html");
  const reset = openTags(quorum, "button").find((tag) => quorum.startsWith("还原<", tag.index + tag.raw.length));
  assert.ok(reset, "还原 button must exist");
  assert.match(reset.attrs.onClick, /^\{\{\s*reset\s*\}\}$/, "还原 must be wired to reset()");

  const component = mountComponent("SettingsQuorum.dc.html");
  let vals = component.renderVals();
  vals.toggle();
  vals.pickSuggest();
  vals.save();
  vals = component.renderVals();
  assert.equal(vals.enabledStr, "false");
  assert.equal(vals.autoStr, "false");
  assert.equal(vals.suggestStr, "true");
  assert.match(vals.savedNote, /未写入/);

  vals.reset();
  vals = component.renderVals();
  assert.equal(vals.enabledStr, "true", "reset restores 启用群主");
  assert.equal(vals.footerEnabledStr, "已启用");
  assert.equal(vals.autoStr, "true", "reset restores the auto mode");
  assert.equal(vals.savedNote, "", "reset clears the save hint");
});

test("SettingsModel does not promise persistence it cannot deliver", () => {
  const model = activeMarkup("SettingsModel.dc.html");
  const text = model.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /演示保存（不写入）/);
  assert.match(text, /未写入 models\.json/);
  assert.doesNotMatch(text, /保存：写入隔离目录 models\.json \+ hub\.json/);

  const component = mountComponent("SettingsModel.dc.html");
  let vals = component.renderVals();
  assert.equal(vals.savedNote, "");
  vals.save();
  vals = component.renderVals();
  assert.match(vals.savedNote, /未写入/);

  // 「清空」要么接上行为，要么别留在可交互原型里。
  const clear = openTags(model, "button").find((tag) => model.startsWith("清空", tag.index + tag.raw.length));
  assert.ok(!clear || "onClick" in clear.attrs, "清空 must not be a dead control");
  const save = openTags(model, "button").find((tag) => model.startsWith("演示保存（不写入）", tag.index + tag.raw.length));
  assert.ok(save, "演示保存（不写入） button must exist");
  assert.match(save.attrs.onClick, /^\{\{\s*save\s*\}\}$/);
});

test("SettingsModel keeps the active item and a visible focus ring", () => {
  const model = activeMarkup("SettingsModel.dc.html");
  const active = openTags(model, "div").filter((tag) => "aria-current" in tag.attrs);
  assert.equal(active.length, 1, "exactly one settings item is the current page");
  assert.equal(active[0].attrs["aria-current"], "page");
  assert.match(model.slice(active[0].index, active[0].index + 1200), /群主模型/);

  const css = model.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  assert.match(css, /:where\(input,button,a\):focus-visible\{[^}]*outline:\s*2px solid var\(--accent\)/);
  const tokens = cssTokens(model);
  assert.ok(contrast(tokens["--accent"], tokens["--bg"]) >= 3, "focus ring must reach 3:1 against the page");
  assert.doesNotMatch(model, /outline:none/);
});

test("SettingsAgents registry exposes table semantics", () => {
  const agents = activeMarkup("SettingsAgents.dc.html");
  const table = openTags(agents, "div").find((tag) => tag.attrs.role === "table");
  assert.ok(table, "registry must be role=table");
  assert.ok(table.attrs["aria-label"], "table needs an accessible name");

  const rows = openTags(agents, "div").filter((tag) => tag.attrs.role === "row");
  assert.equal(rows.length, 7, "one header row plus six agents");
  const rowSlice = (index) => agents.slice(rows[index].index, rows[index + 1]?.index ?? agents.length);
  const headers = rowSlice(0).match(/role="columnheader"/g) ?? [];
  assert.equal(headers.length, 7, "every column has a header");

  // 每个数据行必须正好 7 个单元格，顺序与表头一致。
  for (const [index, row] of rows.slice(1).entries()) {
    assert.ok(row);
    const cells = (rowSlice(index + 1).match(/<span role="cell"/g) ?? []).length;
    assert.equal(cells, 7, `row ${index + 1} must have one cell per column`);
  }
});

test("ThreadConsult tells the truth about example threads and wraps at narrow widths", () => {
  const consult = activeMarkup("ThreadConsult.dc.html");
  const threadLinks = openTags(consult, "a").filter((tag) => tag.attrs.href === "ThreadConsult.dc.html");
  assert.equal(threadLinks.length, 1, "only the completed thread links to the detail page");
  assert.equal(threadLinks[0].attrs["aria-current"], "page");
  assert.equal((consult.match(/data-thread-example="true"/g) ?? []).length, 6, "the other thread states are examples");
  assert.equal((consult.match(/<a [^>]*href="ThreadConsult\.dc\.html"/g) ?? []).length, 1, "examples must not be links");
  assert.match(consult.replace(/<[^>]+>/g, " "), /不跳转/);

  // 标题 / 状态 / 线程 ID 与四步时间线都必须能换行，否则窄宽度下会被裁掉。
  const wrappingRows = [...consult.matchAll(/<div style="display:flex;flex-wrap:wrap;[^"]*">/g)];
  assert.ok(wrappingRows.length >= 3, "title row, meta row and timeline must all wrap");
  const timeline = consult.slice(wrappingRows.at(-1).index);
  for (const step of ["提问", "派发", "答复", "采纳"]) {
    assert.ok(timeline.indexOf(step) > 0, `${step} step must live inside the wrapping timeline`);
  }
  assert.ok(timeline.indexOf("采纳") < timeline.indexOf("</header>"), "the last step must not be pushed out of the header");
  // 换行后步骤之间的竖分隔线会悬在行首，窄宽度下必须收起来。
  assert.equal((consult.match(/class="tl-sep"/g) ?? []).length, 3);
  assert.match(consult, /@media \(max-width:1100px\)\{\.tl-sep\{display:none\}\}/);
});

test("SidebarStates keeps five distinct states, contrast and focus styles", () => {
  const sidebar = activeMarkup("SidebarStates.dc.html");
  const css = sidebar.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const tokens = cssTokens(sidebar);

  // 注册在画布索引里，不能是孤儿文件。
  const canvas = JSON.parse(read("canvas.json"));
  assert.ok(canvas.boards["SidebarStates.dc.html"], "SidebarStates must stay registered on the canvas");
  assert.ok(canvas.order.includes("SidebarStates.dc.html"));
  assert.equal(canvas.boards["SidebarStates.dc.html"].w, 480);

  // 五个状态：名字唯一、各有一个语义色，且颜色互不相同。
  const states = [...sidebar.matchAll(/<div style="font-size:11\.5px;color:var\(--t-main\)">([a-z]+) · ([^<]+)<\/div>/g)]
    .map((m) => ({ id: m[1], label: m[2] }));
  assert.deepEqual(states.map((s) => s.id), ["busy", "waiting", "failed", "done", "idle"]);
  assert.deepEqual(states.map((s) => s.label), ["会诊中", "等你", "失败", "刚完成", "空闲"]);

  const rings = [...sidebar.matchAll(/<span style="flex:none;width:15px;height:15px;margin-top:1px;border-radius:50%;border:2px solid (#[0-9A-Fa-f]{6})"><\/span>/g)]
    .map((m) => m[1]);
  assert.equal(rings.length, 5);
  assert.equal(new Set(rings).size, 5, "each state needs its own ring colour");

  // 环是非文本 UI：对侧栏底色至少 3:1，正文标签至少 4.5:1。
  for (const ring of rings) {
    assert.ok(contrast(ring, tokens["--s1"]) >= 3, `${ring} must reach 3:1 on the sidebar surface`);
  }
  assert.ok(contrast(tokens["--t-main"], tokens["--s1"]) >= 4.5);
  assert.ok(contrast(tokens["--t-hint"], tokens["--s1"]) >= 4.5, "hint text still has to be readable");

  // 焦点环与减少动效都必须真实存在。
  const focus = cssRuleBody(css, ":where(input,button):focus-visible");
  assert.ok(focus, "focus-visible rule must exist");
  assert.match(focus, /outline:\s*2px solid var\(--accent\)/);
  assert.match(focus, /outline-offset:\s*2px/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{[^}]*animation:none/);
  assert.match(css, /transition:none/);

  // 侧栏里“空闲”那一行必须同时带 runtime 标签，避免只剩一个孤零零的状态。
  assert.match(sidebar, /idle · 空闲/);
  assert.match(sidebar, />Quorum<\/span><span[^>]*>pi<\/span><span[^>]*>空闲<\/span>/);

  // 对比度注释要和实际 token 对得上，不能写死一组过期的数字。
  const note = sidebar.replace(/<[^>]+>/g, " ");
  for (const [id, ring] of ["busy", "waiting", "failed", "done", "idle"].map((id, i) => [id, rings[i]])) {
    assert.match(note, new RegExp(`${id} ${contrast(ring, tokens["--s1"])}:1`), `${id} contrast note must match its ring colour`);
  }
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

test("prototype pages carry no machine-specific home paths", () => {
  for (const name of readdirSync(projectDir).filter((file) => file.endsWith(".dc.html"))) {
    const markup = activeMarkup(name);
    assert.doesNotMatch(markup, /\/(?:Users|home)\/[A-Za-z0-9._-]+/, `${name} must not embed a local home directory`);
    assert.doesNotMatch(markup, /[A-Za-z]:\\Users\\/, `${name} must not embed a Windows home directory`);
  }
  // 路径用 $HOME 之类的占位写法，读者一眼能看出不是本机路径。
  assert.match(read("SettingsModel.dc.html"), /\$HOME\/\.agent-hub\/pi\/models\.json/);
});

test("SettingsModel API Key input stays masked", () => {
  const model = read("SettingsModel.dc.html");
  const input = model.match(/<input[^>]*aria-label="API Key"[^>]*>/)?.[0];
  assert.ok(input);
  assert.ok(input.includes('type="password"'));
  assert.doesNotMatch(input, /type="text"/);
});
