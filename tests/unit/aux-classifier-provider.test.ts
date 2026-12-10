import { describe, expect, it } from "vitest";

import { auxModelArgs, type AgentForAuxiliaryModel } from "@/lib/agent-engine/agent/aux-model-args";

const AGENT_OPENAI: AgentForAuxiliaryModel = {
  model: "openai/gpt-5-mini",
  provider: "openai",
  credentialId: "cred-openai-1",
};

describe("where does the auxiliary classifier get model and provider from?", () => {
  it("inheriting from the agent, the provider and the credential come TOGETHER", () => {
    const args = auxModelArgs(undefined, AGENT_OPENAI);
    expect(args.model).toBe("openai/gpt-5-mini");
    expect(
      args.llmOverride,
      "modelo do agente sem o provider dele é o defeito: model id certo para o endpoint errado, 404, turno morto",
    ).toEqual({ provider: "openai", credentialId: "cred-openai-1" });
  });

  it("with env knob, DO NOT force override — the operator chose it, and the choice presupposes the org default", () => {
    const args = auxModelArgs("anthropic/claude-haiku-4-5", AGENT_OPENAI);
    expect(args.model).toBe("anthropic/claude-haiku-4-5");
    expect(
      args.llmOverride,
      "carregar o provider do agente por cima de um modelo escolhido no env inverteria o defeito",
    ).toBeUndefined();
  });

  it("without knob and without agent, don't invent model", () => {
    expect(auxModelArgs(undefined, null)).toEqual({});
  });

  it("agent without published model falls into the org's default, without override", () => {
    const args = auxModelArgs(undefined, { provider: "openai", credentialId: null });
    expect(args).toEqual({});
  });

  it("null credential travels as null, does not disappear", () => {
    const args = auxModelArgs(undefined, { model: "openai/gpt-5-mini", provider: "openai", credentialId: null });
    expect(args.llmOverride).toEqual({ provider: "openai", credentialId: null });
  });
});
