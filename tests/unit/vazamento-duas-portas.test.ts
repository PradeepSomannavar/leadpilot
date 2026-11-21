import { describe, expect, it } from "vitest";

import { detectarVazamentoInterno } from "@/lib/agent-engine/guardrails/vazamento-interno";

describe("porta 1 — identificador opaco é forma, não palavra", () => {
  it.each([
    ["uuid minúsculo", "Seu atendimento é 3f2a1b6c-9d4e-4a7b-8c1d-2e5f6a7b8c9d."],
    ["uuid maiúsculo", "Registrado sob 550E8400-E29B-41D4-A716-446655440000."],
    ["uuid no meio da frase", "Anotei em 6ba7b810-9dad-11d1-80b4-00c04fd430c8, tudo certo."],
  ])("barra: %s", (_n, texto) => {
    expect(detectarVazamentoInterno(texto).achou).toBe(true);
  });
});

describe("porta 2 — código de erro opaco", () => {
  it.each([
    ["SQLSTATE com vizinhança de erro", "Falhou com o erro 23505 ao gravar."],
    ["SQLSTATE depois do código", "23505 é o erro que apareceu."],
    ["código PostgREST", "Retornou PGRST116, tente de novo."],
  ])("barra: %s", (_n, texto) => {
    expect(detectarVazamentoInterno(texto).achou).toBe(true);
  });

  it("código canônico com underscore já era barrado antes (não é regressão nova)", () => {
    // Registrado para a próxima pessoa não achar que estas portas o cobrem: quem
    // pega é a regra de snake_case, e foi medido antes de escrever a regra nova.
    expect(detectarVazamentoInterno("Não consegui: resume_requires_person.").categorias).toContain(
      "snake_case",
    );
  });
});

describe("o que o gate NÃO pode barrar — o vocabulário do cliente", () => {
  it.each([
    ["número de pedido com 5 dígitos", "Seu pedido 2026-00815 saiu para entrega."],
    ["CNPJ", "Confirmei o CNPJ 12.345.678/0001-90."],
    ["CPF", "O CPF 123.456.789-09 está no cadastro."],
    ["data e horário", "Combinado para 12/03/2026 às 14:30:00."],
    ["valor e prazo", "Aprovei 15% para as 200 caixas, entrega em 5 dias úteis."],
    ["telefone", "Ligo no 11 98765-4321 amanhã."],
    ["código de rastreio", "Rastreio BR123456789BR, chega quarta."],
  ])("deixa passar: %s", (_n, texto) => {
    const r = detectarVazamentoInterno(texto);
    expect(r.achou, `barrado por ${r.categorias.join(",")}: ${r.termos.join(", ")}`).toBe(false);
  });

  it("cinco dígitos SOZINHOS não são erro (o discriminador é a vizinhança)", () => {
    expect(detectarVazamentoInterno("Sua nota fiscal 23505 foi emitida.").achou).toBe(false);
  });
});
