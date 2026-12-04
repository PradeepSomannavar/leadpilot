import { describe, expect, it } from "vitest";

import {
  contaSchema,
  ehEntidadeDoCatalogo,
  formaDePagamentoSchema,
  lerAlteracao,
  planoDeContaSchema,
  SCHEMA_POR_ENTIDADE,
  COLUNAS_POR_ENTIDADE,
  ENTIDADES_DO_CATALOGO,
} from "./catalogo";

describe("account", () => {
  it("defaults to cash with no balance or currency", () => {
    const r = contaSchema.parse({ name: "Cash" });
    expect(r).toMatchObject({ kind: "cash", opening_balance_cents: 0 });
    expect(r).not.toHaveProperty("currency");
  });

  it("discards body-provided currency", () => {
    expect(contaSchema.parse({ name: "Cash", currency: "EUR" })).not.toHaveProperty("currency");
  });

  it("deliberately accepts NEGATIVE opening balances", () => {

    expect(contaSchema.parse({ name: "Bank", opening_balance_cents: -150000 })
      .opening_balance_cents).toBe(-150000);
  });

  it("rejects invented account types", () => {
    expect(contaSchema.safeParse({ name: "X", kind: "cripto" }).success).toBe(false);
  });

  it("rejects one-letter names", () => {
    expect(contaSchema.safeParse({ name: "C" }).success).toBe(false);
  });
});

describe("payment method", () => {
  it("may exist WITHOUT account before bank setup", () => {


    expect(formaDePagamentoSchema.safeParse({ name: "Pix" }).success).toBe(true);
    expect(formaDePagamentoSchema.safeParse({ name: "Pix", account_id: null }).success).toBe(true);
  });

  it("rejects non-UUID account ids", () => {
    expect(formaDePagamentoSchema.safeParse({ name: "Pix", account_id: "a-conta" }).success).toBe(
      false,
    );
  });
});

describe("chart of accounts", () => {
  it("REQUIRES direction without default", () => {
    expect(planoDeContaSchema.safeParse({ name: "Serviços" }).success).toBe(false);
    expect(planoDeContaSchema.safeParse({ name: "Serviços", direction: "in" }).success).toBe(true);
    expect(planoDeContaSchema.safeParse({ name: "Commission", direction: "out" }).success).toBe(true);
  });

  it("rejects unknown directions", () => {
    expect(planoDeContaSchema.safeParse({ name: "X", direction: "debito" }).success).toBe(false);
  });
});

describe("entity mapping", () => {
  it("every entity has schema, columns and table", () => {
    for (const key of Object.keys(ENTIDADES_DO_CATALOGO)) {
      const k = key as keyof typeof ENTIDADES_DO_CATALOGO;
      expect(SCHEMA_POR_ENTIDADE[k], key).toBeTruthy();
      expect(COLUNAS_POR_ENTIDADE[k], key).toContain("id");
      expect(COLUNAS_POR_ENTIDADE[k], key).toContain("is_active");
    }
  });

  it("recurrence returns currency to avoid fixed-currency UI amounts (#1531)", () => {


    expect(COLUNAS_POR_ENTIDADE.recorrencias.split(", ")).toContain("currency");
  });

  it("path guard rejects raw table names", () => {


    expect(ehEntidadeDoCatalogo("contas")).toBe(true);
    expect(ehEntidadeDoCatalogo("financial_accounts")).toBe(false);
    expect(ehEntidadeDoCatalogo("../../etc")).toBe(false);
  });
});

describe("PATCH editing — lerAlteracao", () => {
  it("every entity accepts partial bodies and returns ONLY provided keys", () => {
    for (const keyLocal of Object.keys(ENTIDADES_DO_CATALOGO)) {
      const k = keyLocal as keyof typeof ENTIDADES_DO_CATALOGO;
      const r = lerAlteracao(k, { name: "New name" });
      expect(r, keyLocal).toEqual({ ok: true, campos: { name: "New name" } });
    }
  });

  it("commission rules reject two null targets; single targets retain database CHECK", () => {
    expect(
      lerAlteracao("regras_de_comissao", { attendant_user_id: null, event_type_id: null }),
    ).toEqual({ ok: false, mensagem: "Choose at least one person or one service." });
    expect(lerAlteracao("regras_de_comissao", { attendant_user_id: null }).ok).toBe(true);
    expect(lerAlteracao("regras_de_comissao", { percent: 35 })).toEqual({
      ok: true,
      campos: { percent: 35 },
    });
  });

  it("creation validation also applies to editing", () => {
    expect(lerAlteracao("contas", { name: "C" }).ok).toBe(false);
    expect(lerAlteracao("planos_de_conta", { direction: "debito" }).ok).toBe(false);
  });
});
