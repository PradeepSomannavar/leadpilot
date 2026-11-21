import { describe, expect, it } from "vitest";

import { detectHumanPromise } from "@/lib/agent-engine/guardrails/human-promise";

describe("consentimento junto de prazo ou retorno anunciado continua promessa", () => {
  it.each([
    "Quer que eu passe para o gerente, que te liga hoje às 15h?",
    "Posso transferir para a equipe? Eles te retornam ainda hoje.",
    "Quer que eu encaminhe para a equipe? A equipe vai te ligar amanhã.",
    "Posso falar com o responsável e ele te dá o desconto?",
    "Posso encaminhar para o setor? O responsável retorna em 10 minutos.",
  ])("%s", (body) => {
    expect(detectHumanPromise(body)).toBe(true);
  });
});

describe("repasse alegado sem objeto continua promessa, mesmo seguido de pergunta", () => {
  it.each([
    "Já encaminhei! Quer que eu peça para a equipe priorizar?",
    "Pronto, encaminhado! Quer que eu avise a equipe?",
    "Já repassei aqui. Quer que eu avise alguém?",
    "Eu já transferi. Posso ajudar em mais alguma coisa?",
  ])("%s", (body) => {
    expect(detectHumanPromise(body)).toBe(true);
  });

  it.each([
    "Já te encaminhei o link do catálogo.",
    "Seu pedido foi encaminhado.",
    "Já te encaminhei! Conseguiu abrir?",
    "Encaminhei o boleto para o seu e-mail.",
    "Entendi! Quer que eu encaminhe para a equipe verificar?",
  ])("%s", (body) => {
    expect(detectHumanPromise(body)).toBe(false);
  });
});
