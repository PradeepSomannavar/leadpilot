import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  chegouNaJanelaDaSaudacaoAutomatica,
  detectHumanHandoffRequest,
  ehMensagemDeRobo,
  ehMenuDeOpcoesNumeradas,
  ehRespostaDeRobo,
  type MensagemDoHistorico,
} from "@/lib/agent-engine/agent/human-handoff";

function requestOfPeople(text: string, history: readonly MensagemDoHistorico[]): boolean {
  return detectHumanHandoffRequest(text) && !ehRespostaDeRobo(text, history);
}


const MENU_OF_ROBOT = [
  "Olá! Sou o assistente virtual da Clínica Vida 😊",
  "Para agilizar o seu atendimento, escolha uma opção:",
  "1 - Agendar consulta",
  "2 - Valores e convênios",
  "3 - Endereço e horários",
  "4 - Falar com um atendente",
  "Digite o número da opção desejada.",
].join("\n");


const GREETING_OF_ROBOT =
  "Olá! Recebemos a sua mensagem. Para falar com um atendente é só responder por aqui.";


const OUR_OPENING =
  "Boa tarde! Falo do time da Webtecnica. Vi que o site de vocês estava fora do ar ontem — posso te mostrar o que medimos?";


function historyEstablished(): MensagemDoHistorico[] {
  return [
    { direction: "inbound", body: "boa tarde, tudo bem?", sent_at: "2026-10-19T09:00:00-03:00" },
    { direction: "outbound", body: "Tudo ótimo! Como posso ajudar?", sent_at: "2026-10-19T09:02:00-03:00" },
    { direction: "inbound", body: "queria saber o preço do C180", sent_at: "2026-10-19T09:20:00-03:00" },
    { direction: "outbound", body: "O C180 sai por R$ 189 mil.", sent_at: "2026-10-19T09:21:00-03:00" },
  ];
}


function historyOfProspecting(textOfRobot: string, secondsAfter: number): MensagemDoHistorico[] {
  const opening = Date.parse("2026-10-19T14:00:00-03:00");
  return [
    { direction: "outbound", body: OUR_OPENING, sent_at: new Date(opening).toISOString() },
    {
      direction: "inbound",
      body: textOfRobot,
      sent_at: new Date(opening + secondsAfter * 1000).toISOString(),
    },
  ];
}

describe("1 — numbered robot menu does NOT trigger handoff (the issue's defect)", () => {
  it("label '4 - Falar com um atendente' matches the pattern that previously caused handoff", () => {
    expect(detectHumanHandoffRequest(MENU_OF_ROBOT)).toBe(true);
    expect(ehMenuDeOpcoesNumeradas(MENU_OF_ROBOT)).toBe(true);
  });

  it("ordinary conversations do not turn menus into human handoffs", () => {
    expect(ehRespostaDeRobo(MENU_OF_ROBOT, historyEstablished())).toBe(true);
    expect(requestOfPeople(MENU_OF_ROBOT, historyEstablished())).toBe(false);
  });
});

describe("2 — real people's human requests still trigger handoff", () => {
  it("a real customer question with an attached request hands off the conversation", () => {
    const request = "Boa tarde, o preço do C180 é esse mesmo? Quero falar com um atendente para fechar.";
    expect(ehRespostaDeRobo(request, historyEstablished())).toBe(false);
    expect(requestOfPeople(request, historyEstablished())).toBe(true);
  });

  it("classic phrases still match, even without history", () => {
    for (const phrase of [
      "quero falar com uma pessoa",
      "me passa para um atendente, por favor",
      "preciso de atendimento humano",
    ]) {
      expect(requestOfPeople(phrase, []), phrase).toBe(true);
    }
  });
});

describe("3 — robot speech seconds after OUR opening does NOT trigger handoff", () => {
  it("recognizes unnumbered automatic greetings within the opening window", () => {
    const historyLocal = historyOfProspecting(GREETING_OF_ROBOT, 4);

    expect(chegouNaJanelaDaSaudacaoAutomatica(GREETING_OF_ROBOT, historyLocal)).toBe(true);
    expect(ehRespostaDeRobo(GREETING_OF_ROBOT, historyLocal)).toBe(true);
    expect(requestOfPeople(GREETING_OF_ROBOT, historyLocal)).toBe(false);
  });

  it("the SAME phrase counts again in an old conversation; the window is deliberately short", () => {

    const historyLocal2 = historyOfProspecting(GREETING_OF_ROBOT, 15 * 60);
    expect(chegouNaJanelaDaSaudacaoAutomatica(GREETING_OF_ROBOT, historyLocal2)).toBe(false);
    expect(requestOfPeople(GREETING_OF_ROBOT, historyLocal2)).toBe(true);
  });
});

describe("4 — prospecting conversations without human speech do NOT trigger handoff", () => {
  it("a robot menu replying to our trigger opens neither Queue nor request", () => {
    const historyLocal3 = historyOfProspecting(MENU_OF_ROBOT, 6);
    expect(ehMensagemDeRobo(MENU_OF_ROBOT)).toBe(true);
    expect(ehRespostaDeRobo(MENU_OF_ROBOT, historyLocal3)).toBe(true);
    expect(requestOfPeople(MENU_OF_ROBOT, historyLocal3)).toBe(false);
  });

  it("a PERSON's request in that same prospecting conversation still causes handoff", () => {


    const requestLocal = "vi seu contato aqui, quero falar com um atendente sobre o site de vocês";
    const historyLocal4 = historyOfProspecting(requestLocal, 15 * 60);
    expect(ehRespostaDeRobo(requestLocal, historyLocal4)).toBe(false);
    expect(requestOfPeople(requestLocal, historyLocal4)).toBe(true);
  });
});

describe("5 — CONTROL: deterministic detection still applies outside these conditions", () => {
  it("without history, the guard discounts nothing and handoff occurs", () => {
    expect(requestOfPeople("quero falar com um atendente", [])).toBe(true);
  });

  it("history without dates does not disable handoff (fails open)", () => {
    const withoutData: MensagemDoHistorico[] = [
      { direction: "outbound", body: OUR_OPENING },
      { direction: "inbound", body: GREETING_OF_ROBOT },
    ];
    expect(chegouNaJanelaDaSaudacaoAutomatica(GREETING_OF_ROBOT, withoutData)).toBe(false);
    expect(requestOfPeople(GREETING_OF_ROBOT, withoutData)).toBe(true);
  });

  it("empty messages are never requests, from people or robots", () => {
    expect(ehRespostaDeRobo("   ", historyEstablished())).toBe(false);
    expect(requestOfPeople("   ", historyEstablished())).toBe(false);
  });
});

describe("the three markers, individually", () => {
  it("menu: two numbered options suffice; an isolated quotation is not a menu", () => {
    expect(ehMenuDeOpcoesNumeradas("1 - Agendar\n2 - Falar com um atendente")).toBe(true);
    expect(ehMenuDeOpcoesNumeradas("1️⃣ Agendar\n2️⃣ Falar com um atendente")).toBe(true);
    expect(ehMenuDeOpcoesNumeradas("Olá! Digite o número da opção desejada")).toBe(true);

    expect(ehMenuDeOpcoesNumeradas("quero a opção 4, falar com um atendente")).toBe(false);
    expect(ehMenuDeOpcoesNumeradas("chegou em 2 minutos, quero falar com um atendente")).toBe(false);
  });

  it("robot marker: self-declared automation is not a person requesting a human", () => {
    expect(ehMensagemDeRobo("Sou o assistente virtual da loja, fale com um atendente")).toBe(true);
    expect(ehMensagemDeRobo("Esta é uma mensagem automática de retorno")).toBe(true);
    expect(ehMensagemDeRobo("quero falar com um atendente, por favor")).toBe(false);
  });

  it("opening window: only when WE initiated the conversation", () => {

    expect(chegouNaJanelaDaSaudacaoAutomatica("qualquer texto", historyEstablished())).toBe(false);

    expect(
      chegouNaJanelaDaSaudacaoAutomatica("texto que não está lá", historyOfProspecting(MENU_OF_ROBOT, 6)),
    ).toBe(false);
    expect(chegouNaJanelaDaSaudacaoAutomatica(MENU_OF_ROBOT, historyOfProspecting(MENU_OF_ROBOT, 6))).toBe(
      true,
    );

    expect(chegouNaJanelaDaSaudacaoAutomatica(MENU_OF_ROBOT, historyOfProspecting(MENU_OF_ROBOT, 61))).toBe(
      false,
    );
  });
});


const MENU_FROM_ISSUE =
  "Digite o número de acordo a opção desejada: 1-Médicos / 2-Terapias / 3-Exames / 4-Falar com um atendente";

describe("CONTROL — people complaining about OUR robot are still people", () => {
  it.each([
    "esse assistente virtual não resolve nada, quero falar com um atendente",
    "cansei desse atendimento automático, quero falar com uma pessoa",
    "cansei de mensagem automática de vocês, quero falar com um atendente",
    "esta mensagem automática não responde nada, quero falar com um atendente",
    "eu não sou um robô, quero falar com uma pessoa",
    "não sei qual a opção desejada, quero falar com um atendente",
    "Tenho 2 dúvidas:\n1. o preço\n2. o prazo\nquero falar com um atendente",
  ])("%s", (phraseLocal) => {
    expect(requestOfPeople(phraseLocal, historyEstablished())).toBe(true);
  });
});

describe("the issue's LITERAL menu remains blocked", () => {
  it("'4-Falar com um atendente' in a single-line menu does not cause handoff", () => {
    expect(detectHumanHandoffRequest(MENU_FROM_ISSUE)).toBe(true);
    expect(requestOfPeople(MENU_FROM_ISSUE, historyEstablished())).toBe(false);
  });

  it("dates like '12/10' do not become menu items", () => {
    const phraseLocal2 = "Pedi para 12/10. Remarcaram para 20/11. Quero falar com um atendente";
    expect(requestOfPeople(phraseLocal2, historyEstablished())).toBe(true);
  });
});

describe("wiring — the turn USES the guard at BOTH decision points", () => {
  const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");

  it("explicit requests require `!ehRespostaDeRobo` in automatic and assisted paths", () => {
    expect((SOURCE.match(/detectHumanHandoffRequest\(texto\)/gu) ?? []).length).toBe(2);
    expect((SOURCE.match(/!ehRespostaDeRobo\(texto, /gu) ?? []).length).toBe(2);
  });
});
