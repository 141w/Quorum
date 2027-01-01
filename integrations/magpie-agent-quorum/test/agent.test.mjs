import test from "node:test";
import assert from "node:assert/strict";
import { agent, connect } from "../agent.js";

test("descriptor targets Quorum's two config files", () => {
  assert.equal(agent.id, "quorum");
  assert.equal(agent.config, "~/.agent-hub/pi/models.json");
  assert.equal(agent.startup.config, "~/.agent-hub/hub.json");
  assert.equal(agent.startup.model, "quorum.model");
  assert.equal(agent.startup.keys["quorum.provider"], "magpie");
});

test("connect writes a pi provider pointing at the magpie gateway", () => {
  const gateway = { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "magpie-quorum-test" };
  const model = { id: "group/free", name: "free · routing group", context: 1000000, output: 131072, images: true };
  const out = connect({ gateway, model, models: [model, { id: "step/step-5", name: "Step 5", context: 1000000, output: 64000 }] });
  const provider = out["providers.magpie"];
  assert.equal(provider.baseUrl, gateway.v1);
  assert.equal(provider.api, "openai-completions");
  assert.equal(provider.apiKey, gateway.key);
  assert.deepEqual(provider.models[0], {
    id: "group/free",
    name: "free · routing group",
    contextWindow: 1000000,
    maxTokens: 131072,
    input: ["text", "image"],
  });
  assert.equal(provider.models.length, 2, "the chosen model must not be duplicated");
  assert.deepEqual(provider.models[1].input, ["text"]);
});
