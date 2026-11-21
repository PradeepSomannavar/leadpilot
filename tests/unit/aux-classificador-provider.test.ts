import { describe, expect, it } from "vitest";

import { auxModelArgs, type AgenteParaAux } from "@/lib/agent-engine/agent/aux-model-args";

const AGENTE_OPENAI: AgenteParaAux = {
  model: "openai/gpt-5-mini",
  provider: "openai",
  credentialId: "cred-openai-1",
};

describe("de onde o classificador auxiliar tira modelo e provider", () => {
  it("herdando do agente, o provider e a credencial vêm JUNTO", () => {
    const args = auxModelArgs(undefined, AGENTE_OPENAI);
    expect(args.model).toBe("openai/gpt-5-mini");
    expect(
      args.llmOverride,
      "modelo do agente sem o provider dele é o defeito: model id certo para o endpoint errado, 404, turno morto",
    ).toEqual({ provider: "openai", credentialId: "cred-openai-1" });
  });

  it("com knob de env, NÃO força override — o operador escolheu, e a escolha pressupõe o default da org", () => {
    const args = auxModelArgs("anthropic/claude-haiku-4-5", AGENTE_OPENAI);
    expect(args.model).toBe("anthropic/claude-haiku-4-5");
    expect(
      args.llmOverride,
      "carregar o provider do agente por cima de um modelo escolhido no env inverteria o defeito",
    ).toBeUndefined();
  });

  it("sem knob e sem agente, não inventa modelo", () => {
    expect(auxModelArgs(undefined, null)).toEqual({});
  });

  it("agente sem modelo publicado cai no default da org, sem override", () => {
    const args = auxModelArgs(undefined, { provider: "openai", credentialId: null });
    expect(args).toEqual({});
  });

  it("credencial nula viaja como nula, não some", () => {
    const args = auxModelArgs(undefined, { model: "openai/gpt-5-mini", provider: "openai", credentialId: null });
    expect(args.llmOverride).toEqual({ provider: "openai", credentialId: null });
  });
});
