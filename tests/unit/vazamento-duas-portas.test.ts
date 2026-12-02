import { describe, expect, it } from "vitest";

import { detectarVazamentoInterno } from "@/lib/agent-engine/guardrails/vazamento-interno";

describe("port 1 — opaque identifier is form, not word", () => {
  it.each([
    ["uuid minúsculo", "Seu atendimento é 3f2a1b6c-9d4e-4a7b-8c1d-2e5f6a7b8c9d."],
    ["uuid maiúsculo", "Registrado sob 550E8400-E29B-41D4-A716-446655440000."],
    ["uuid no meio da frase", "Anotei em 6ba7b810-9dad-11d1-80b4-00c04fd430c8, tudo certo."],
  ])("barra: %s", (n, text) => {
    expect(detectarVazamentoInterno(text).achou).toBe(true);
  });
});

describe("port 2 — opaque error code", () => {
  it.each([
    ["SQLSTATE com vizinhança de erro", "Falhou com o erro 23505 ao gravar."],
    ["SQLSTATE depois do código", "23505 é o erro que apareceu."],
    ["código PostgREST", "Retornou PGRST116, tente de novo."],
  ])("barra: %s", (n, text) => {
    expect(detectarVazamentoInterno(text).achou).toBe(true);
  });

  it("canonical code with underscore was already blocked before (it is not a new regression)", () => {


    expect(detectarVazamentoInterno("Não consegui: resume_requires_person.").categorias).toContain(
      "snake_case",
    );
  });
});

describe("what the gate CANNOT block — the customer's vocabulary", () => {
  it.each([
    ["número de pedido com 5 dígitos", "Seu pedido 2026-00815 saiu para entrega."],
    ["CNPJ", "Confirmei o CNPJ 12.345.678/0001-90."],
    ["CPF", "O CPF 123.456.789-09 está no cadastro."],
    ["data e horário", "Combinado para 12/03/2026 às 14:30:00."],
    ["valor e prazo", "Aprovei 15% para as 200 caixas, entrega em 5 dias úteis."],
    ["telefone", "Ligo no 11 98765-4321 amanhã."],
    ["código de rastreio", "Rastreio BR123456789BR, chega quarta."],
  ])("let it pass: %s", (n, text) => {
    const r = detectarVazamentoInterno(text);
    expect(r.achou, `barrado por ${r.categorias.join(",")}: ${r.termos.join(", ")}`).toBe(false);
  });

  it("five digits ALONE are not an error (the discriminator is the neighborhood)", () => {
    expect(detectarVazamentoInterno("Sua nota fiscal 23505 foi emitida.").achou).toBe(false);
  });
});
