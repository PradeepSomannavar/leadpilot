import { describe, expect, it } from "vitest";

import {
  camposQueMudaram,
  defsDoPadraoDoFunil,
  MENSAGEM_DE_FORA_DO_PADRAO,
  MENSAGEM_DE_PADRAO_INVALIDO,
  mensagemDaRecusa,
  recusasDePadrao,
  validaPadraoDoCampo,
} from "@/lib/leads/padrao-do-campo";


const IDADES = {
  key: "idades",
  label: "Idades das crianças",
  type: "text",
  padrao: "^\\d{1,2}(,\\d{1,2})*$",
  mensagem_padrao: "Use só números separados por vírgula, ex.: 2,9",
};

describe("validatePadraoDoCampo — no default, the field is the same as usual", () => {
  it("absence of `padrao` leaves the value free, whatever it may be", () => {
    expect(
      validaPadraoDoCampo({ key: "obs", label: "Notes" }, "qualquer coisa digitada"),
    ).toEqual({
      ok: true,
    });
    expect(validaPadraoDoCampo({ key: "obs", padrao: undefined }, 42)).toEqual({ ok: true });

    expect(
      validaPadraoDoCampo({ key: "obs", mensagem_padrao: "só números" }, "texto livre"),
    ).toEqual({ ok: true });
  });

  it("the example from the issue: `2,9` matches, `dois` and `123` do not match", () => {
    expect(validaPadraoDoCampo(IDADES, "2,9")).toEqual({ ok: true });
    expect(validaPadraoDoCampo(IDADES, "2")).toEqual({ ok: true });
    expect(validaPadraoDoCampo(IDADES, "1,2,3,4")).toEqual({ ok: true });
    expect(validaPadraoDoCampo(IDADES, "123")).toEqual({ ok: false, motivo: "fora_do_padrao" });
    expect(validaPadraoDoCampo(IDADES, "dois")).toEqual({ ok: false, motivo: "fora_do_padrao" });
    expect(validaPadraoDoCampo(IDADES, " 2,9 ")).toEqual({ ok: false, motivo: "fora_do_padrao" });
  });

  it("blank or null value remains free: mandatory is another rule", () => {
    expect(validaPadraoDoCampo(IDADES, "")).toEqual({ ok: true });
    expect(validaPadraoDoCampo(IDADES, "   ")).toEqual({ ok: true });
    expect(validaPadraoDoCampo(IDADES, null)).toEqual({ ok: true });
    expect(validaPadraoDoCampo(IDADES, undefined)).toEqual({ ok: true });
  });

  it("number and boolean are validated as text; object and list CLOSE", () => {
    expect(validaPadraoDoCampo(IDADES, 29)).toEqual({ ok: true });
    expect(validaPadraoDoCampo({ key: "x", padrao: "^(sim|nao)$" }, true)).toEqual({
      ok: false,
      motivo: "fora_do_padrao",
    });


    expect(validaPadraoDoCampo(IDADES, ["2", "9"])).toEqual({
      ok: false,
      motivo: "fora_do_padrao",
    });
    expect(validaPadraoDoCampo(IDADES, { valor: "2,9" })).toEqual({
      ok: false,
      motivo: "fora_do_padrao",
    });
  });
});

describe("invalid regex configured — failure CLOSED and readable", () => {
  const BROKEN = { key: "idades", label: "Idades", padrao: "^\\d{1,2(" };

  it("does not launch: the door closes with reason, the form does not drop", () => {
    expect(() => validaPadraoDoCampo(BROKEN, "2,9")).not.toThrow();
    expect(validaPadraoDoCampo(BROKEN, "2,9")).toEqual({ ok: false, motivo: "padrao_invalido" });
  });

  it("does not become 'accept all': the broken regex refuses, does not approve", () => {
    expect(validaPadraoDoCampo(BROKEN, "qualquer coisa")).toEqual({
      ok: false,
      motivo: "padrao_invalido",
    });


    expect(validaPadraoDoCampo(BROKEN, "")).toEqual({ ok: false, motivo: "padrao_invalido" });
    expect(validaPadraoDoCampo(BROKEN, null)).toEqual({ ok: false, motivo: "padrao_invalido" });
  });

  it('`padrao` blank also closes: `new RegExp("")` matches everything', () => {
    expect(validaPadraoDoCampo({ key: "x", padrao: "" }, "qualquer coisa")).toEqual({
      ok: false,
      motivo: "padrao_invalido",
    });
    expect(validaPadraoDoCampo({ key: "x", padrao: "   " }, "qualquer coisa")).toEqual({
      ok: false,
      motivo: "padrao_invalido",
    });
  });
});

describe("messageOfRefusal — the phrase is FROM THE FIELD, never generic", () => {
  it("non-standard: the `mensagem_padrao` of the field", () => {
    const [refusal] = recusasDePadrao([IDADES], { idades: "dois" });
    expect(refusal).toBeDefined();
    expect(mensagemDaRecusa(refusal!)).toBe(IDADES.mensagem_padrao);
    expect(mensagemDaRecusa(refusal!)).not.toBe(MENSAGEM_DE_FORA_DO_PADRAO);
  });

  it("without `mensagem_padrao`, the generic one — and it exists in the three catalogs", () => {
    const [refusal] = recusasDePadrao([{ key: "idades", padrao: "^\\d+$" }], { idades: "abc" });
    expect(mensagemDaRecusa(refusal!)).toBe(MENSAGEM_DE_FORA_DO_PADRAO);
  });

  it("broken regex uses CONFIG phrase, not format phrase", () => {
    const [refusal] = recusasDePadrao(
      [{ key: "idades", padrao: "^\\d{1,2(", mensagem_padrao: IDADES.mensagem_padrao }],
      { idades: "2,9" },
    );
    expect(refusal?.motivo).toBe("padrao_invalido");
    expect(mensagemDaRecusa(refusal!)).toBe(MENSAGEM_DE_PADRAO_INVALIDO);
    expect(mensagemDaRecusa(refusal!)).not.toBe(IDADES.mensagem_padrao);
  });
});

describe("refusalsDePadrao — the batch that the API and AI send", () => {
  it("only WRITTEN and WITH definition keys are evaluated", () => {
    expect(recusasDePadrao([], { idades: "dois" })).toEqual([]);
    expect(recusasDePadrao([{ key: "outro", label: "Other" }], { idades: "dois" })).toEqual([]);
    expect(recusasDePadrao([IDADES], { outro: "dois" })).toEqual([]);

    expect(recusasDePadrao([IDADES], {})).toEqual([]);
    expect(recusasDePadrao([IDADES], undefined)).toEqual([]);
  });

  it("loads field, label, reason and configured message", () => {
    expect(recusasDePadrao([IDADES], { idades: "dois" })).toEqual([
      {
        campo: "idades",
        rotulo: "Idades das crianças",
        motivo: "fora_do_padrao",
        mensagemPadrao: IDADES.mensagem_padrao,
      },
    ]);

    expect(recusasDePadrao([{ key: "idades", padrao: "^\\d+$" }], { idades: "x" })).toEqual([
      { campo: "idades", rotulo: "idades", motivo: "fora_do_padrao" },
    ]);
  });

  it("the same field in two funnels: the value must match ALL patterns", () => {
    const twoPipelines = [
      { key: "idades", label: "Idades", padrao: "^\\d{1,2}$" },
      { key: "idades", label: "Idades (import)", padrao: "^\\d{1,2},\\d{1,2}$" },
    ];


    expect(recusasDePadrao(twoPipelines, { idades: "2,9" })).toEqual([
      { campo: "idades", rotulo: "Idades", motivo: "fora_do_padrao" },
    ]);

    expect(recusasDePadrao(twoPipelines, { idades: "2" })).toEqual([
      { campo: "idades", rotulo: "Idades (import)", motivo: "fora_do_padrao" },
    ]);
  });

  it("several non-standard fields are all output, in order of values", () => {
    const defs = [IDADES, { key: "localizador", label: "Localizador", padrao: "^[A-Z0-9]{6}$" }];
    expect(
      recusasDePadrao(defs, { idades: "dois", localizador: "abc" }).map((r) => r.campo),
    ).toEqual(["idades", "localizador"]);
    expect(recusasDePadrao(defs, { idades: "2,9", localizador: "ABC123" })).toEqual([]);
  });
});



describe("campoQueMudaram — the map that PATCH sends against what is recorded", () => {
  it("key with the SAME value is out of judgment", () => {

    expect(camposQueMudaram({ tem_criancas: "nao", idades: "dois" }, { tem_criancas: "nao", idades: "dois" })).toEqual({});
  });

  it("the key that changed enters, with the new value", () => {
    expect(camposQueMudaram({ idades: "x" }, { idades: "2,9" })).toEqual({ idades: "x" });
  });

  it("new field enters; field that disappeared does not become a refusal", () => {
    expect(camposQueMudaram({ entrega: "15 dias" }, {})).toEqual({ entrega: "15 dias" });


    expect(camposQueMudaram({}, { idades: "dois" })).toEqual({});
  });

  it("without previous readable state everything is new — the old behavior", () => {
    expect(camposQueMudaram({ idades: "dois" }, null)).toEqual({ idades: "dois" });
    expect(camposQueMudaram({ idades: "dois" }, "lixo")).toEqual({ idades: "dois" });
    expect(camposQueMudaram(undefined, { idades: "dois" })).toEqual({});
  });
});

describe("defsDoPadraoDoFunil — the scope separates the two tokens (#2852)", () => {
  const settings = {
    fields: [
      { key: "idades", label: "Idades", type: "text", padrao: "^\\d+$" },
      { key: "aniversario", label: "Aniversário", type: "text", padrao: "^\\d{1,2}/\\d{1,2}$", escopo: "contato" },
    ],
  };

  it("without a declared scope, the standard applies to BUSINESS — business as usual", () => {
    expect(defsDoPadraoDoFunil(settings).map((d) => d.key)).toEqual(["idades"]);
    expect(defsDoPadraoDoFunil(settings, "negocio").map((d) => d.key)).toEqual(["idades"]);
  });

  it("Only the fields `contato` are included in the contact form", () => {
    expect(defsDoPadraoDoFunil(settings, "contato").map((d) => d.key)).toEqual(["aniversario"]);
  });

  it("crooked reading continues fail-open", () => {
    expect(defsDoPadraoDoFunil(null, "contato")).toEqual([]);
    expect(defsDoPadraoDoFunil({ fields: "x" }, "contato")).toEqual([]);
  });
});

