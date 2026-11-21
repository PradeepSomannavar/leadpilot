import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  agendaStallGate,
  anunciaVerificacaoDeAgenda,
  BEFORE_SEND_GATES,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";

function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-08-29T13:57:00Z"),
    body: "",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...overrides,
  };
}

/** As quatro ferramentas de agenda — o agente que tem todas. */
const TODAS = [
  "crm_find_free_slots",
  "crm_book_appointment",
  "crm_reschedule_appointment",
  "crm_find_and_book_appointment",
] as const;
/** O agente de clínica que só olha a agenda. */
const SO_CONSULTA = ["crm_find_free_slots"] as const;

const FRASE_MEDIDA_1 =
  "😄 Isso! Sobre a segunda de manhã, vou verificar as opções de horário para a avaliação " +
  "da sua moto e te passo assim que tiver a confirmação.";
const FRASE_MEDIDA_2 =
  "Cristiano, estou confirmando com a equipe os horários disponíveis para segunda-feira " +
  "de manhã e já te passo as opções.";

describe("agendaStallGate — veta a promessa vazia, nunca a checagem de verdade", () => {
  it("veta a frase medida em produção quando armado e a ferramenta não rodou", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false }, body: FRASE_MEDIDA_1 }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
  });

  it("veta a segunda frase medida (deferência 'com a equipe')", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false }, body: FRASE_MEDIDA_2 }),
    );
    expect(v.pass).toBe(false);
  });

  it("DESARMADO (campo ausente) é no-op — caller que não conhece agenda não arma nada", () => {
    const v = agendaStallGate.evaluate(baseCtx({ body: FRASE_MEDIDA_1 }));
    expect(v.pass).toBe(true);
  });

  it("agente sem crm_book_appointment (active: false) é no-op mesmo com a frase", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { active: false, ferramentas: TODAS, toolCalledThisTurn: false }, body: FRASE_MEDIDA_1 }),
    );
    expect(v.pass).toBe(true);
  });

  it("a ferramenta JÁ rodou neste turno: a MESMA frase passa — checou de verdade", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: true }, body: FRASE_MEDIDA_1 }),
    );
    expect(v.pass).toBe(true);
  });

  it("fala legítima sobre agenda, sem promessa vazia, passa mesmo sem a ferramenta ter rodado", () => {
    // "Amanhã, a oficina abre às 9h" — frase real da mesma conversa medida, dita ANTES do
    // lead pedir confirmação. Não é "vou verificar/confirmar": não deve ser vetada.
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: "Amanhã, a oficina abre às 9h. Posso agendar a avaliação para esse horário.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("'vou verificar' fora de contexto de agenda (outro assunto) passa — o padrão exige substantivo de agenda por perto", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: "Vou verificar o seu endereço de entrega e já te retorno.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  const FRASE_CHAMAR_VER =
    "Vou chamar a responsável pra ver os horários.";

  it("veta 'vou chamar a responsável pra ver os horários' sem ferramenta (#970)", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: FRASE_CHAMAR_VER,
      }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
  });

  it("a mesma frase passa depois de crm_find_free_slots neste turno", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: true },
        body: FRASE_CHAMAR_VER,
      }),
    );
    expect(v.pass).toBe(true);
  });

  const armado = { active: true, ferramentas: TODAS, toolCalledThisTurn: false } as const;

  it.each([
    ["quem vê é o cliente (antes do ver)", "Vou te mandar o link pra você ver a agenda do evento."],
    ["quem vê é o cliente (depois do ver)", "Estou aqui para ver o que você precisa: agendamento, orçamento ou dúvida?"],
    ["'a ver' não é checagem", "Vou explicar: isso não tem nada a ver com o seu agendamento."],
    ["'a ver' não é checagem (ajudar a ver)", "Estou aqui pra te ajudar a ver horários, valores e tratamentos."],
    ["'ver:' é marcador de fala", "Vamos ver: horário de funcionamento é das 8h às 18h."],
    ["o substantivo está uma oração adiante", "Vou te explicar como funciona pra ver se faz sentido marcar um horário."],
  ])("não veta quando %s", (_corte, body) => {
    expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(true);
  });

  it.each([
    "Vou ver os horários disponíveis e já te falo.",
    "Estou falando com a recepção pra ver as vagas de amanhã.",
    "Vou dar uma olhada aqui no sistema pra ver se tem vaga amanhã cedo.",
    "Vou conversar com o pessoal da recepção para ver a agenda de sexta.",
  ])("veta a promessa de olhar a agenda: %s", (body) => {
    expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(false);
  });

  it("limite conhecido: substantivo além de 25 caracteres depois do ver escapa", () => {
    const body = "Vou ver aqui no sistema quais são os horários livres.";
    expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(true);
  });

  it("limite conhecido: pedir um dado antes de consultar ainda veta", () => {
    const body = "Vou precisar do seu nome completo para ver a disponibilidade.";
    expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(false);
  });

  it("veta confirmação categórica sem checar de verdade ('está confirmado')", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: "Perfeito, Cristiano! 😊 Seu agendamento está confirmado para amanhã às 9h.",
      }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
    expect(v.reason).toContain("You claimed a time is confirmed/booked without having called `crm_find_free_slots`, `crm_book_appointment`, `crm_reschedule_appointment` ou `crm_find_and_book_appointment` THIS turn.");
  });

  it("veta a variante 'está certinho' (segunda frase medida do mesmo incidente)", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: "Confirmando: seu agendamento está certinho para amanhã às 9h.",
      }),
    );
    expect(v.pass).toBe(false);
  });

  it("confirmação categórica passa quando a ferramenta JÁ rodou neste turno", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: true },
        body: "Seu agendamento está confirmado para amanhã às 9h.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("'o agendamento está uma bagunça' (sem particípio de confirmação) não é falso positivo", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: "O agendamento está uma bagunça esse mês, mas isso é outro assunto.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("a razão do veto nomeia as ferramentas de agenda — o modelo precisa saber QUAL chamar", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false }, body: FRASE_MEDIDA_1 }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_find_free_slots");
    expect(v.reason).toContain("crm_book_appointment");
    expect(v.reason).toContain("crm_reschedule_appointment");
    expect(v.reason).toContain("crm_find_and_book_appointment");
  });

  it("no outro ramo do veto (confirmação categórica) a lista é a mesma", () => {
    // Dois textos, uma lista: o ramo `confirmedSemChecar` monta a frase com a
    // MESMA variável, e é o ramo que o teste da lista não exercitava.
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: false },
        body: "Perfeito! Seu agendamento está confirmado para amanhã às 9h.",
      }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_find_and_book_appointment");
  });

  it("a quem SÓ consulta o veto continua nomeando só a consulta", () => {
    // O agente de clínica que só olha a agenda: cobrar dele uma marcação seria
    // pedir o que ele não tem como fazer.
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: SO_CONSULTA, toolCalledThisTurn: false }, body: FRASE_MEDIDA_1 }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_find_free_slots");
    expect(v.reason).not.toContain("crm_book_appointment");
    expect(v.reason).not.toContain("crm_find_and_book_appointment");
  });

  it("quem tem SÓ a conjunta ouve o nome da conjunta — e nunca o da avulsa nem o da remarcação", () => {
    const agenda = {
      active: true,
      ferramentas: ["crm_find_free_slots", "crm_find_and_book_appointment"],
      toolCalledThisTurn: false,
    };
    for (const body of [FRASE_MEDIDA_1, "Perfeito! Seu agendamento está confirmado para amanhã às 9h."]) {
      const v = agendaStallGate.evaluate(baseCtx({ agenda, body }));
      if (v.pass) throw new Error("inalcançável");
      expect(v.reason).toContain("crm_find_and_book_appointment");
      expect(v.reason).toContain("crm_find_free_slots");
      expect(v.reason).not.toContain("crm_book_appointment");
      expect(v.reason).not.toContain("crm_reschedule_appointment");
    }
  });

  it("está na cadeia global e é o mesmo objeto exportado", () => {
    expect(BEFORE_SEND_GATES).toContain(agendaStallGate);
  });
});

const FONTE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("fiação do gate — a EXECUÇÃO da ferramenta de agenda arma o sinal, não a decisão de chamar", () => {
  it("send_message passa `agenda` calculado a partir de toolIds e da flag de execução", () => {
    const i = FONTE_INBOUND.indexOf("send_message: tool({");
    const j = FONTE_INBOUND.indexOf("update_lead_state: tool({", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    const corpo = FONTE_INBOUND.slice(i, j);
    expect(corpo).toMatch(
      /active:\s*agentConfig !== null && temFerramentaDeAgenda\(agentConfig\.toolIds\)/,
    );
    expect(corpo).toMatch(
      /ferramentas:\s*agentConfig === null \? \[\] : ferramentasDeAgendaDoAgente\(agentConfig\.toolIds\)/,
    );
    expect(corpo).toMatch(/toolCalledThisTurn:\s*agendaToolCalledThisTurn/);
  });

  it("as três tools de agenda são marcadas na montagem — não só crm_book_appointment", () => {
    expect(FONTE_INBOUND).toMatch(/AGENDA_TOOL_NAMES = new Set\(\[/);
    expect(FONTE_INBOUND).toContain("'crm_find_free_slots'");
    expect(FONTE_INBOUND).toContain("'crm_book_appointment'");
    expect(FONTE_INBOUND).toContain("'crm_reschedule_appointment'");
    expect(FONTE_INBOUND).toContain("'crm_find_and_book_appointment'");
    expect(FONTE_INBOUND).toMatch(/agendaToolCalledThisTurn = true/);
  });
});

describe("#1019 — a promessa de agenda que o padrão deixava passar", () => {
  // O contexto do gate fala em LISTA de ferramentas desde a #831 (a main):
  // `ferramentas` e a lista exata do agente, e e ela que o veto nomeia.
  const armado = { active: true, ferramentas: TODAS, toolCalledThisTurn: false };

  it("⭐ veta 'vou verificar seu atendimento' (a promessa do relato)", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: armado, body: "Vou verificar seu atendimento e já te retorno." }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
  });

  it("⭐ veta 'vou organizar seu atendimento' (o VERBO do relato)", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: armado,
        body: "Deixa comigo, vou organizar seu atendimento e já te aviso.",
      }),
    );
    expect(v.pass).toBe(false);
  });

  it("veta a promessa com o substantivo que a própria tela usa ('consulta', 'sessão')", () => {
    for (const body of [
      "Estou verificando sua consulta e já confirmo.",
      "Vou consultar os horários para a sua sessão.",
    ]) {
      expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(false);
    }
  });

  it("a MESMA frase do relato passa quando a ferramenta rodou neste turno", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: TODAS, toolCalledThisTurn: true },
        body: "Vou organizar seu atendimento e já te aviso.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("continua sem falso positivo em conversa que não promete checar nada", () => {
    for (const body of [
      "O atendimento de vocês é excelente, obrigado!",
      "Vou verificar o seu endereço de entrega e já te retorno.",
    ]) {
      expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(true);
    }
  });
});

describe("#1038 — serviço colado ao verbo, nunca o assunto da frase", () => {
  const armado = { active: true, ferramentas: TODAS, toolCalledThisTurn: false };

  const CONTROLE_NEGATIVO = [
    "Vou confirmar se o plano cobre a consulta",
    "Vou verificar o valor da sessão de fisioterapia",
    "Vou consultar o resultado da sua consulta com o médico",
    "Estou verificando o histórico do seu atendimento anterior",
    "Vou verificar o status do seu pedido e já retorno sobre o atendimento",
    "Vou organizar as informações do seu atendimento",
  ] as const;

  it.each(CONTROLE_NEGATIVO)("CONTROLE- passa — o serviço é assunto, não objeto: %s", (body) => {
    expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(true);
  });

  it("CONTROLE+ continua VETANDO — a promessa vazia do relato #1019, com substantivo de agenda e de serviço", () => {
    for (const body of [
      "Vou verificar as opções de horário e te passo assim que tiver",
      "Vou verificar seu atendimento e já te retorno",
    ]) {
      const v = agendaStallGate.evaluate(baseCtx({ agenda: armado, body }));
      expect(v.pass).toBe(false);
      if (v.pass) throw new Error("inalcançável");
      expect(v.code).toBe("agenda_stall_sem_ferramenta");
    }
  });

  it("CONTROLE- continua passando — 'verificar' fora de contexto de agenda", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: armado, body: "Vou verificar o seu endereço de entrega" }),
    );
    expect(v.pass).toBe(true);
  });

  it("o 'colado' admite artigo e possessivo — 'o seu atendimento' casa como 'seu atendimento'", () => {
    for (const body of [
      "Vou verificar o seu atendimento e já te retorno.",
      "Vou organizar o atendimento dela e já te aviso.",
      "Vou verificar a consulta marcada para amanhã.",
    ]) {
      expect(agendaStallGate.evaluate(baseCtx({ agenda: armado, body })).pass).toBe(false);
    }
  });
});

describe("teste 10 do aceite — 'Confirmado: dia/hora' abrindo a frase é afirmação consumada", () => {
  const armado = { active: true, ferramentas: TODAS, toolCalledThisTurn: false };
  const FRASES_MEDIDAS = [
    "Confirmado: manicure dia 29/10 às 9h.",
    "Confirmado, a 9h está livre pra manicure na quinta, dia 29/10. 😊",
  ] as const;

  it.each(FRASES_MEDIDAS)("⭐ veta sem ferramenta no turno: %s", (body) => {
    const v = agendaStallGate.evaluate(baseCtx({ agenda: armado, body }));
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
    // O ramo é o `confirmedSemChecar`: a razão tem de dizer que ELE AFIRMOU, não que
    // prometeu verificar — e nomear as ferramentas de agenda do agente.
    expect(v.reason).toContain("You claimed a time is confirmed/booked without having called `crm_find_free_slots`, `crm_book_appointment`, `crm_reschedule_appointment` ou `crm_find_and_book_appointment` THIS turn.");
    expect(v.reason).toContain("crm_reschedule_appointment");
  });

  it.each(FRASES_MEDIDAS)("a MESMA frase passa quando a ferramenta rodou no turno: %s", (body) => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: { ...armado, toolCalledThisTurn: true }, body }),
    );
    expect(v.pass).toBe(true);
  });

  it("borda — só dia não veta: 'Confirmado! Te chamo amanhã' é compromisso de mensagem", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: armado, body: "Confirmado! Te chamo amanhã sobre o orçamento." }),
    );
    expect(v.pass).toBe(true);
  });

  it("borda — só hora não veta: 'Confirmado: te ligo às 14h' é retorno, não horário de agenda", () => {
    const v = agendaStallGate.evaluate(
      baseCtx({ agenda: armado, body: "Confirmado: te ligo às 14h com a resposta." }),
    );
    expect(v.pass).toBe(true);
  });
});

describe("anunciaVerificacaoDeAgenda — a regra do gate, sem o estado do turno", () => {
  it.each([
    FRASE_MEDIDA_1,
    FRASE_MEDIDA_2,
    "Vou chamar a responsável pra ver os horários.",
    "Vou verificar os horários de quinta e já te aviso.",
  ])("anuncia: %s",
    (body) => {
      expect(anunciaVerificacaoDeAgenda(body)).toBe(true);
    },
  );

  it.each([
    "Amanhã, a oficina abre às 9h. Posso agendar a avaliação para esse horário.",
    "Vou verificar o seu endereço de entrega e já te retorno.",
    "Seu horário está confirmado para quinta às 10h.",
  ])("não anuncia: %s", (body) => {
    expect(anunciaVerificacaoDeAgenda(body)).toBe(false);
  });
});
