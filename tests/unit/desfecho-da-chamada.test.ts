import { describe, expect, it } from "vitest";

import { recusaDaChamada, rotuloDaRecusa } from "../../lib/mcp/desfecho-da-chamada";

describe("refusalOfCall — the catalog formats", () => {
  it("`{ erro, mensagem }` (external data, recipes, knowledge)", () => {
    expect(
      recusaDaChamada({ erro: "sem_destino", mensagem: "nenhum funil nesta receita." }),
    ).toEqual({ codigo: "sem_destino", mensagem: "nenhum funil nesta receita.", origem: "erro" });
  });

  it("`{ erro }` without message uses the code itself as text", () => {
    expect(recusaDaChamada({ erro: "tabela_nao_encontrada" })).toEqual({
      codigo: "tabela_nao_encontrada",
      mensagem: "tabela_nao_encontrada",
      origem: "erro",
    });
  });

  it("`{ permitido: false, motivo }` (contact and funnel scope)", () => {
    expect(
      recusaDaChamada({ permitido: false, motivo: "fora_da_conversa", mensagem: "não é seu." }),
    ).toEqual({ codigo: "fora_da_conversa", mensagem: "não é seu.", origem: "permitido" });
  });

  it("`{ error: string }` (what the bridge returns to the model)", () => {
    expect(recusaDaChamada({ error: "circuit_breaker_same_tool" })).toEqual({
      codigo: "circuit_breaker_same_tool",
      mensagem: "circuit_breaker_same_tool",
      origem: "error",
    });
  });

  it("`{ error: { code, message } }` — stores the code and message", () => {
    expect(recusaDaChamada({ ok: false, error: { code: "x", message: "sem canal" } })).toEqual({
      codigo: "x",
      mensagem: "sem canal",
      origem: "error",
    });
  });

  it("`{ ok: false }` (tools nativas do run)", () => {
    expect(recusaDaChamada({ ok: false, motivo: "reabertura_cria_novo" })).toEqual({
      codigo: "reabertura_cria_novo",
      mensagem: "reabertura_cria_novo",
      origem: "ok",
    });
  });

  it("writing without an outcome has its own code — it is neither success nor common failure", () => {
    expect(recusaDaChamada({ error: "prazo", resultado_incerto: true, mensagem: "sem desfecho" })).toEqual({
      codigo: "resultado_incerto",
      mensagem: "sem desfecho",
      origem: "incerto",
    });
  });

  it("Loose text does not become code — `motivo` only receives machine-readable code", () => {
    expect(recusaDaChamada({ error: "Negócio não encontrado nesta organização." })).toEqual({
      codigo: null,
      mensagem: "Negócio não encontrado nesta organização.",
      origem: "error",
    });
  });

  describe("success remains success (positive control against emptiness)", () => {
    it.each([
      { lead: { id: "l1" } },
      { lead: { id: "l1" }, erro: null },
      { ok: true, dados: 42 },
      { erro: "" },
      [1, 2, 3],
      null,
      "texto",
    ])("%j", (result) => {
      expect(recusaDaChamada(result)).toBeNull();
    });
  });
});

describe("labelOfRecusa — the name that the panel already reads", () => {
  it("scope refusal keeps `contato_da_conversa:`", () => {
    expect(
      rotuloDaRecusa({ codigo: "fora_da_conversa", mensagem: "x", origem: "permitido" }),
    ).toBe("contato_da_conversa:fora_da_conversa");
  });

  it("the rest use `recusa_da_ferramenta:` — sem_destination is not refusal of contact", () => {
    expect(rotuloDaRecusa({ codigo: "sem_destino", mensagem: "x", origem: "erro" })).toBe(
      "recusa_da_ferramenta:sem_destino",
    );
  });

  it("without code, the label carries the message", () => {
    expect(rotuloDaRecusa({ codigo: null, mensagem: "sem canal", origem: "error" })).toBe(
      "recusa_da_ferramenta:sem canal",
    );
  });
});
