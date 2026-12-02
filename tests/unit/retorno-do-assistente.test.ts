import { describe, expect, it } from "vitest";

import { detectarPromessaDeRetornoDoAssistente } from "@/lib/agent-engine/guardrails/retorno-do-assistente";


const RETURN_ASSISTANT: readonly string[] = [

  "Combinado, retomamos daqui a duas horas.",
  "Combinado, retomamos daqui a duas horas. Até já!",
  "Vou retomar o contato na segunda.",
  "Irei retomar o contato amanhã.",
  "Retomamos amanhã às 10h, combinado?",
  "Combinado, amanhã retomamos.",
  "Retomamos a conversa na sexta-feira.",
  "Combinado! Te chamo mais tarde.",
  "Perfeito, volto a falar com você depois.",
  "Vou voltar a falar com você amanhã.",
  "A gente se fala mais tarde, então.",

  "COMBINADO, RETOMAMOS DAQUI A DUAS HORAS!",
];


const NOT_AND_RETURN_ASSISTANT: readonly string[] = [

  "Bom dia! Como posso ajudar?",
  "Nosso horário é de segunda a sexta, das 8h às 18h.",
  "Qual prazo você julga ideal?",
  "Consigo te oferecer quinta às 14h ou sexta às 10h.",
  "Te retorno com a proposta em breve.",
  "Vou encaminhar as informações do site imobiliário para análise e te retorno com a proposta.",
  "Vou analisar e te retorno com a proposta.",
  "Vou levar isso para avaliação interna e te dou um retorno.",
  "Combinado! Te retorno amanhã de manhã.",

  "vou te enviar o link",
  "vou preparar seu orçamento",
  "já te mando o boleto",
  "vou anotar aqui",

  "Posso te chamar de Marcos?",
  "Como prefere que eu te chame?",
  "Te chamei ontem mas não tive retorno.",
  "Prefiro te chamar de você, tudo bem?",

  "O sistema retoma automaticamente.",
  "Retomando o que conversamos, o prazo é de 3 dias.",

  "Quer retomar de onde paramos?",
  "Para retomar o atendimento, me confirme seu CPF.",
  "Você pode retomar o pagamento pelo link.",
  "Quando quiser retomar a conversa, estou aqui.",


  "Vamos retomar de onde paramos: qual o seu CEP?",
  "Vamos retomar? Me conta o que faltou.",
  "Então retomamos: qual o seu CPF?",
  "Retomo o que você disse: o pedido é o 123.",
  "Vamos retomar o agendamento: prefere segunda ou terça?",
  "Retomo o que você disse: você prefere sexta às 14h, certo?",
  "Vamos retomar de onde paramos: o horário de amanhã às 10h ainda serve?",
  "Então retomamos: sua consulta fica para quinta-feira, ok?",
  "Retomo as 2 opções que te passei: plano mensal ou anual",
  "Vamos retomar seu pedido: qual a próxima etapa que você quer ver?",
  "Retomo a segunda via do boleto: o vencimento é dia 10",
  "Vamos retomar o agendamento da sua consulta de amanhã às 10h?",
  "Sua consulta é amanhã às 10h, vamos retomar o cadastro?",
  "Nos falamos sobre isso na sua última visita.",

  "Vou chamar o responsável para te ajudar.",
];

describe("detectAssistantReturnPromise — calibration (issue #2916)", () => {
  it.each(RETURN_ASSISTANT)("DETECTS the assistant's own return: %s", (body) => {
    expect(detectarPromessaDeRetornoDoAssistente(body)).toBe(true);
  });

  it.each(NOT_AND_RETURN_ASSISTANT)("DOES NOT detect (legitimate speech/other layer): %s", (body) => {
    expect(detectarPromessaDeRetornoDoAssistente(body)).toBe(false);
  });

  it("no-op on empty string or just spaces", () => {
    expect(detectarPromessaDeRetornoDoAssistente("")).toBe(false);
    expect(detectarPromessaDeRetornoDoAssistente("   \n  ")).toBe(false);
  });
});
