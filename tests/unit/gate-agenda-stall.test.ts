import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  calendarStallGate,
  announcesCalendarCheck,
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


const ALL = [
  "crm_find_free_slots",
  "crm_book_appointment",
  "crm_reschedule_appointment",
  "crm_find_and_book_appointment",
] as const;

const ONLY_QUERY = ["crm_find_free_slots"] as const;

const PHRASE_MEASUREMENT_1 =
  "😄 Isso! Sobre a segunda de manhã, vou verificar as opções de horário para a avaliação " +
  "da sua moto e te passo assim que tiver a confirmação.";
const PHRASE_MEASUREMENT_2 =
  "Cristiano, estou confirmando com a equipe os horários disponíveis para segunda-feira " +
  "de manhã e já te passo as opções.";

describe("calendarStallGate — vetoes empty promises, never truth checks", () => {
  it("vetoes the phrase measured in production when armed and the tool did not rotate", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false }, body: PHRASE_MEASUREMENT_1 }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
  });

  it("vetoes the second measured sentence (deference 'with the team')", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false }, body: PHRASE_MEASUREMENT_2 }),
    );
    expect(v.pass).toBe(false);
  });

  it("DISARMED (absent field) is no-op — caller who does not know the agenda does not arm anything", () => {
    const v = calendarStallGate.evaluate(baseCtx({ body: PHRASE_MEASUREMENT_1 }));
    expect(v.pass).toBe(true);
  });

  it("agent without crm_book_appointment (active: false) is no-op even with the phrase", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { active: false, ferramentas: ALL, toolCalledThisTurn: false }, body: PHRASE_MEASUREMENT_1 }),
    );
    expect(v.pass).toBe(true);
  });

  it("the tool has ALREADY run this turn: the SAME sentence passes — actually checked", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: true }, body: PHRASE_MEASUREMENT_1 }),
    );
    expect(v.pass).toBe(true);
  });

  it("legitimate talk about the agenda, without empty promises, it passes even without the tool having run", () => {


    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: "Amanhã, a oficina abre às 9h. Posso agendar a avaliação para esse horário.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("'I'll check' outside the agenda context (another subject) passes — the pattern requires an agenda noun nearby", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: "Vou verificar o seu endereço de entrega e já te retorno.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  const PHRASE_CALL_SEE =
    "Vou chamar a responsável pra ver os horários.";

  it("veto 'I'll call the person in charge to check the timetable' without tool (#970)", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: PHRASE_CALL_SEE,
      }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
  });

  it("the same sentence passes after crm_find_free_slots this turn", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: true },
        body: PHRASE_CALL_SEE,
      }),
    );
    expect(v.pass).toBe(true);
  });

  const armed = { active: true, ferramentas: ALL, toolCalledThisTurn: false } as const;

  it.each([
    ["quem vê é o cliente (antes do ver)", "Vou te mandar o link pra você ver a agenda do evento."],
    ["quem vê é o cliente (depois do ver)", "Estou aqui para ver o que você precisa: agendamento, orçamento ou dúvida?"],
    ["'a ver' não é checagem", "Vou explicar: isso não tem nada a ver com o seu agendamento."],
    ["'a ver' não é checagem (ajudar a ver)", "Estou aqui pra te ajudar a ver horários, valores e tratamentos."],
    ["'ver:' é marcador de fala", "Vamos ver: horário de funcionamento é das 8h às 18h."],
    ["o substantivo está uma oração adiante", "Vou te explicar como funciona pra ver se faz sentido marcar um horário."],
  ])("does not veto when %s", (cut, body) => {
    expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(true);
  });

  it.each([
    "Vou ver os horários disponíveis e já te falo.",
    "Estou falando com a recepção pra ver as vagas de amanhã.",
    "Vou dar uma olhada aqui no sistema pra ver se tem vaga amanhã cedo.",
    "Vou conversar com o pessoal da recepção para ver a agenda de sexta.",
  ])("vetoes the promise to look at the agenda: %s", (body) => {
    expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(false);
  });

  it("known limit: noun beyond 25 characters after see escapes", () => {
    const body = "Vou ver aqui no sistema quais são os horários livres.";
    expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(true);
  });

  it("known limit: requesting data before consulting still vetoes", () => {
    const body = "Vou precisar do seu nome completo para ver a disponibilidade.";
    expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(false);
  });

  it("vetoes categorical confirmation without actually checking ('it's confirmed')", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: "Perfeito, Cristiano! 😊 Seu agendamento está confirmado para amanhã às 9h.",
      }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
    expect(v.reason).toContain("You claimed a time is confirmed/booked without having called `crm_find_free_slots`, `crm_book_appointment`, `crm_reschedule_appointment` ou `crm_find_and_book_appointment` THIS turn.");
  });

  it("vetoes the variant 'it's right' (second measured sentence from the same incident)", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: "Confirmando: seu agendamento está certinho para amanhã às 9h.",
      }),
    );
    expect(v.pass).toBe(false);
  });

  it("categorical confirmation passes when the tool has ALREADY run in this turn", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: true },
        body: "Seu agendamento está confirmado para amanhã às 9h.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("'scheduling is a mess' (without confirmation participle) is not a false positive", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: "O agendamento está uma bagunça esse mês, mas isso é outro assunto.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("the veto reason names the agenda tools — the model needs to know WHICH to call", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false }, body: PHRASE_MEASUREMENT_1 }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_find_free_slots");
    expect(v.reason).toContain("crm_book_appointment");
    expect(v.reason).toContain("crm_reschedule_appointment");
    expect(v.reason).toContain("crm_find_and_book_appointment");
  });

  it("in the other branch of the veto (categorical confirmation) the list is the same", () => {


    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: false },
        body: "Perfeito! Seu agendamento está confirmado para amanhã às 9h.",
      }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_find_and_book_appointment");
  });

  it("whoever ONLY consults the veto continues to nominate only the consultation", () => {


    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { active: true, ferramentas: ONLY_QUERY, toolCalledThisTurn: false }, body: PHRASE_MEASUREMENT_1 }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_find_free_slots");
    expect(v.reason).not.toContain("crm_book_appointment");
    expect(v.reason).not.toContain("crm_find_and_book_appointment");
  });

  it("whoever has ONLY the joint hears the name of the joint — and never the name of the single or the rescheduling", () => {
    const calendar = {
      active: true,
      ferramentas: ["crm_find_free_slots", "crm_find_and_book_appointment"],
      toolCalledThisTurn: false,
    };
    for (const body of [PHRASE_MEASUREMENT_1, "Perfeito! Seu agendamento está confirmado para amanhã às 9h."]) {
      const v = calendarStallGate.evaluate(baseCtx({ agenda: calendar, body }));
      if (v.pass) throw new Error("inalcançável");
      expect(v.reason).toContain("crm_find_and_book_appointment");
      expect(v.reason).toContain("crm_find_free_slots");
      expect(v.reason).not.toContain("crm_book_appointment");
      expect(v.reason).not.toContain("crm_reschedule_appointment");
    }
  });

  it("is in the global chain and is the same exported object", () => {
    expect(BEFORE_SEND_GATES).toContain(calendarStallGate);
  });
});

const SOURCE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("gate wiring — EXECUTING the schedule tool arms the signal, not the call decision", () => {
  it("send_message passes `agenda` calculated from toolIds and the run flag", () => {
    const i = SOURCE_INBOUND.indexOf("send_message: tool({");
    const j = SOURCE_INBOUND.indexOf("update_lead_state: tool({", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    const bodyLocal = SOURCE_INBOUND.slice(i, j);
    expect(bodyLocal).toMatch(
      /active:\s*agentConfig !== null && hasCalendarTool\(agentConfig\.toolIds\)/,
    );
    expect(bodyLocal).toMatch(
      /ferramentas:\s*agentConfig === null \? \[\] : agentCalendarTools\(agentConfig\.toolIds\)/,
    );
    expect(bodyLocal).toMatch(/toolCalledThisTurn:\s*agendaToolCalledThisTurn/);
  });

  it("the three calendar tools are marked in the assembly — not just crm_book_appointment", () => {
    expect(SOURCE_INBOUND).toMatch(/AGENDA_TOOL_NAMES = new Set\(\[/);
    expect(SOURCE_INBOUND).toContain("'crm_find_free_slots'");
    expect(SOURCE_INBOUND).toContain("'crm_book_appointment'");
    expect(SOURCE_INBOUND).toContain("'crm_reschedule_appointment'");
    expect(SOURCE_INBOUND).toContain("'crm_find_and_book_appointment'");
    expect(SOURCE_INBOUND).toMatch(/agendaToolCalledThisTurn = true/);
  });
});

describe("#1019 — the promise of an agenda that the standard missed", () => {


  const armed = { active: true, ferramentas: ALL, toolCalledThisTurn: false };

  it("⭐ vetoes 'I will check your service' (the promise in the report)", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: armed, body: "Vou verificar seu atendimento e já te retorno." }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");
  });

  it("⭐ vetoes 'I will organize your care' (the VERB of the report)", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: armed,
        body: "Deixa comigo, vou organizar seu atendimento e já te aviso.",
      }),
    );
    expect(v.pass).toBe(false);
  });

  it("vetoes the promise with the noun that the screen itself uses ('consultation', 'session')", () => {
    for (const body of [
      "Estou verificando sua consulta e já confirmo.",
      "Vou consultar os horários para a sua sessão.",
    ]) {
      expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(false);
    }
  });

  it("the SAME sentence from the report passes when the tool ran this shift", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({
        agenda: { active: true, ferramentas: ALL, toolCalledThisTurn: true },
        body: "Vou organizar seu atendimento e já te aviso.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("continues without false positives in a conversation that does not promise to check anything", () => {
    for (const body of [
      "O atendimento de vocês é excelente, obrigado!",
      "Vou verificar o seu endereço de entrega e já te retorno.",
    ]) {
      expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(true);
    }
  });
});

describe("#1038 — service attached to the verb, never the subject of the sentence", () => {
  const armed = { active: true, ferramentas: ALL, toolCalledThisTurn: false };

  const CONTROL_NEGATIVE = [
    "Vou confirmar se o plano cobre a consulta",
    "Vou verificar o valor da sessão de fisioterapia",
    "Vou consultar o resultado da sua consulta com o médico",
    "Estou verificando o histórico do seu atendimento anterior",
    "Vou verificar o status do seu pedido e já retorno sobre o atendimento",
    "Vou organizar as informações do seu atendimento",
  ] as const;

  it.each(CONTROL_NEGATIVE)("CONTROL - passes — the service is a subject, not an object: %s", (body) => {
    expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(true);
  });

  it("CONTROLE+ continues VETOING — the empty promise of report #1019, with agenda and service nouns", () => {
    for (const body of [
      "Vou verificar as opções de horário e te passo assim que tiver",
      "Vou verificar seu atendimento e já te retorno",
    ]) {
      const v = calendarStallGate.evaluate(baseCtx({ agenda: armed, body }));
      expect(v.pass).toBe(false);
      if (v.pass) throw new Error("inalcançável");
      expect(v.code).toBe("agenda_stall_sem_ferramenta");
    }
  });

  it("CONTROL - continues to pass — 'check' outside the agenda context", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: armed, body: "Vou verificar o seu endereço de entrega" }),
    );
    expect(v.pass).toBe(true);
  });

  it("'colado' admits article and possessive — 'your service' matches 'your service'", () => {
    for (const body of [
      "Vou verificar o seu atendimento e já te retorno.",
      "Vou organizar o atendimento dela e já te aviso.",
      "Vou verificar a consulta marcada para amanhã.",
    ]) {
      expect(calendarStallGate.evaluate(baseCtx({ agenda: armed, body })).pass).toBe(false);
    }
  });
});

describe("acceptance test 10 — 'Confirmed: day/time' opening the sentence is a completed affirmation", () => {
  const armed = { active: true, ferramentas: ALL, toolCalledThisTurn: false };
  const PHRASES_MEASUREMENTS = [
    "Confirmado: manicure dia 29/10 às 9h.",
    "Confirmado, a 9h está livre pra manicure na quinta, dia 29/10. 😊",
  ] as const;

  it.each(PHRASES_MEASUREMENTS)("⭐ vetoes without a tool in the turn: %s", (body) => {
    const v = calendarStallGate.evaluate(baseCtx({ agenda: armed, body }));
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("agenda_stall_sem_ferramenta");


    expect(v.reason).toContain("You claimed a time is confirmed/booked without having called `crm_find_free_slots`, `crm_book_appointment`, `crm_reschedule_appointment` ou `crm_find_and_book_appointment` THIS turn.");
    expect(v.reason).toContain("crm_reschedule_appointment");
  });

  it.each(PHRASES_MEASUREMENTS)("the SAME sentence passes when the tool rotated in the shift: %s", (body) => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: { ...armed, toolCalledThisTurn: true }, body }),
    );
    expect(v.pass).toBe(true);
  });

  it("edge — day alone does not veto: 'Confirmado! Te chamo amanhã' is a message commitment", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: armed, body: "Confirmado! Te chamo amanhã sobre o orçamento." }),
    );
    expect(v.pass).toBe(true);
  });

  it("edge — only time doesn't veto: 'Confirmed: I'll call you at 2pm' is a return, not an agenda time", () => {
    const v = calendarStallGate.evaluate(
      baseCtx({ agenda: armed, body: "Confirmado: te ligo às 14h com a resposta." }),
    );
    expect(v.pass).toBe(true);
  });
});

describe("announceVerificacaoDeAgenda — the gate rule, without the shift status", () => {
  it.each([
    PHRASE_MEASUREMENT_1,
    PHRASE_MEASUREMENT_2,
    "Vou chamar a responsável pra ver os horários.",
    "Vou verificar os horários de quinta e já te aviso.",
  ])("anuncia: %s",
    (body) => {
      expect(announcesCalendarCheck(body)).toBe(true);
    },
  );

  it.each([
    "Amanhã, a oficina abre às 9h. Posso agendar a avaliação para esse horário.",
    "Vou verificar o seu endereço de entrega e já te retorno.",
    "Seu horário está confirmado para quinta às 10h.",
  ])("does not announce: %s", (body) => {
    expect(announcesCalendarCheck(body)).toBe(false);
  });
});
