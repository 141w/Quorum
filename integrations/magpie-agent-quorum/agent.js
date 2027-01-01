// Quorum keeps the group leader's provider in ~/.agent-hub/pi/models.json (the
// pi config read with PI_CODING_AGENT_DIR=~/.agent-hub/pi) and the chosen model
// in ~/.agent-hub/hub.json (quorum.model + quorum.provider).
//
// `config` is where connect() writes the gateway provider. `startup` is where
// magpie writes the model selection, so the row behaves like PiG's: one key in
// each file, everything else left alone, and both restored on disconnect.
//
// The gateway key is written into models.json as pi's apiKey. magpie generates
// a key per agent, counts requests under this agent's id, and stashes the old
// provider object before the first write.

export const agent = {
  id: "quorum",
  name: "Quorum · Agent Hub",
  config: "~/.agent-hub/pi/models.json",
  startup: {
    config: "~/.agent-hub/hub.json",
    model: "quorum.model",
    keys: { "quorum.provider": "magpie" },
  },
  dir: "~/.agent-hub",
  ua: ["pi", "agent-hub", "quorum"],
  notice:
    "群主在每次巡检时读取配置：改完等下一次巡检或重启 Hub 生效。Quorum 的群主默认未启用（hub.json 的 quorum.enabled），需要时请自行打开。",
};

/** Map one of magpie's model descriptions to pi's model object in models.json. */
function piModel(m) {
  const out = { id: m.id, name: m.name || m.id };
  if (typeof m.context === "number" && m.context > 0) out.contextWindow = m.context;
  if (typeof m.output === "number" && m.output > 0) out.maxTokens = m.output;
  out.input = m.images ? ["text", "image"] : ["text"];
  return out;
}

export function connect({ gateway, model, models }) {
  const seen = new Set();
  const list = [];
  for (const m of [model, ...(models || [])]) {
    if (!m || typeof m.id !== "string" || seen.has(m.id)) continue;
    seen.add(m.id);
    list.push(piModel(m));
  }
  return {
    "providers.magpie": {
      baseUrl: gateway.v1,
      api: "openai-completions",
      apiKey: gateway.key,
      name: "magpie",
      models: list,
    },
  };
}
