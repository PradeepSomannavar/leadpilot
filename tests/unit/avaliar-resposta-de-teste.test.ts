import { describe, expect, it } from "vitest";

import { avaliarRespostaDeTeste } from "@/lib/ai/agents/avaliar-resposta-de-teste";
import { BEFORE_SEND_GATES } from "@/lib/agent-engine/guardrails/before-send";

describe("response evaluation on the Test button", () => {
  it("gets the REAL leak measured in production", () => {


    const r = avaliarRespostaDeTeste(
      "As execuções mais recentes deram erro na ação de webhook: unsafe_url:https_required",
    );
    expect(r.passou).toBe(false);
    expect(r.termos.length).toBeGreaterThan(0);
  });

  it("approves the translated answer — the one that gate produced after the veto", () => {


    const r = avaliarRespostaDeTeste(
      "Verifiquei as regras automáticas. A integração foi bloqueada porque o endereço " +
        "configurado não atende ao requisito de conexão segura. Posso encaminhar para a equipe.",
    );
    expect(r.passou).toBe(true);
    expect(r.termos).toEqual([]);
  });

  it("missing response is NOT approved by default", () => {


    expect(avaliarRespostaDeTeste(undefined).naoAvaliados.length).toBeGreaterThan(0);
  });

  it("empty text (blocked test) does not come out as `passou: true`", () => {

    for (const empty of [undefined, "", "   \n"]) {
      const r = avaliarRespostaDeTeste(empty);
      expect(r.passou, JSON.stringify(empty)).toBe(false);
      expect(r.avaliado, JSON.stringify(empty)).toBe(false);

      expect(r.termos).toEqual([]);
    }
    expect(avaliarRespostaDeTeste("olá, tudo bem?").avaliado).toBe(true);
  });

  it("declare what you did NOT evaluate — the list is the fix, not a detail", () => {
    const r = avaliarRespostaDeTeste("olá, tudo bem?");
    expect(r.passou).toBe(true);


    expect(r.naoAvaliados.length).toBeGreaterThan(0);
    for (const n of r.naoAvaliados) {
      expect(n.porque, `${n.gate} sem motivo legível`).not.toBe("");
    }
  });

  it("does not promise no cost or confuse textual checking with engine preview", () => {
    const r = avaliarRespostaDeTeste("olá");
    const semantico = r.naoAvaliados.find((n) => n.gate === "semantic_promise");
    expect(semantico?.porque).toContain("this text check doesn't call a model; the engine preview may call an additional model");
    expect(semantico?.porque).not.toMatch(/não gasta|sem (?:chamada|custo)/i);
    expect(semantico?.porque).toContain("doesn't call a model; the engine preview may call an additional model");
  });

  it("the reason for each non-evaluation is written to the BUSINESS OWNER", () => {
    const text = avaliarRespostaDeTeste("oi")
      .naoAvaliados.map((n) => n.porque)
      .join(" ")
      .toLowerCase();
    for (const jargao of ["ledger", "send_", "gate", "trace", "payload", "jsonb"]) {
      expect(text, `jargão no motivo mostrado ao usuário: ${jargao}`).not.toContain(jargao);
    }
  });

  it("the unevaluated list covers the gates of the REAL chain — not a made-up list", () => {
    const declared = new Set(avaliarRespostaDeTeste("oi").naoAvaliados.map((n) => n.gate));


    const expected = BEFORE_SEND_GATES.map((g) => g.name).filter((n) => n !== "internal_vocabulary");
    expect([...declared].sort()).toEqual([...expected].sort());
  });
});

describe("response evaluation on the Test button — product media (#2490)", () => {
  const limpo = "Segue a foto do produto que você pediu.";
  const prepared = {
    codigo: "IP15",
    produtoResolvido: true,
    fotosCadastradas: 1,
    fotosPreparadas: 1,
    anexos: [{ kind: "image" as const, storagePath: "org/dry-run/catalogo-a.jpg", mime: "image/jpeg" }],
  };

  it("Clean text with PENDING photo is not approved", () => {


    const r = avaliarRespostaDeTeste(limpo, [
      { ...prepared, fotosPreparadas: 0, anexos: [], falha: { code: "midia_nao_preparada", message: "x" } },
    ]);
    expect(r.passou).toBe(false);
    expect(r.midia).toHaveLength(1);
  });

  it("clean text with the prepared photo passes — the guard doesn't disapprove everything", () => {
    expect(avaliarRespostaDeTeste(limpo, [prepared]).passou).toBe(true);
  });
});
