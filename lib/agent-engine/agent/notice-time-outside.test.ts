import { describe, expect, it } from "vitest";

import {
  MAX_TEXT_LENGTH,
  sendAfterHoursNotice,
  readHolidayAfterHoursNoticeText,
  readAfterHoursNoticeText,
  todayNoticeText,
  type NoticeContact,
  type NoticePorts,
} from "@/lib/agent-engine/agent/notice-time-outside";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const SESSION = "55555555-5555-4555-8555-555555555555";


const WINDOW = {
  timezone: "America/Sao_Paulo",
  start: "08:00",
  end: "18:00",
  weekdays: [1, 2, 3, 4, 5],
};


const ALL_SOULS_DAY_10_H = new Date("2026-11-02T13:00:00.000Z");

const ALL_SOULS_DAY_20_H = new Date("2026-11-02T23:00:00.000Z");

const DAY_BUSINESS_20_H = new Date("2026-11-03T23:00:00.000Z");

const NOTICE =
  "Nosso atendimento funciona de segunda a sexta, das 8h às 18h. Recebemos sua mensagem e respondemos no próximo horário de atendimento.";
const NOTICE_HOLIDAY =
  "Hoje é feriado nacional e não estamos atendendo. Recebemos sua mensagem e respondemos no próximo dia útil.";

interface Cenario {
  contato?: Partial<NoticeContact>;

  feriadoHoje?: boolean;
  jaAvisado?: boolean;
  pacing?: { liberado: boolean; motivo?: string };
}

function scenario(options: Cenario = {}) {
  const sent: { body: string; chave: string }[] = [];
  const ports: NoticePorts = {
    async leContato() {
      return {
        isBlocked: false,
        forceHuman: false,
        isAnonymized: false,
        phoneNumber: "+5511988887777",
        ...options.contato,
      };
    },
    async ehNumeroInterno() {
      return false;
    },
    async jaAvisado() {
      return options.jaAvisado ?? false;
    },

    async ehFeriadoNacionalHoje() {
      return options.feriadoHoje ?? false;
    },
    pacing: {
      async decide() {
        return options.pacing ?? { liberado: true };
      },
      async registraEnvio() {},
    },
    async envia(input) {
      sent.push({ body: input.body, chave: input.chave });
    },
  };
  return { portas: ports, enviados: sent };
}

async function triggers(inputLocal: {
  agora: Date;
  texto: string | null;
  textoDeFeriado?: string | null;

  ehFeriadoNacional?: boolean;
  cenario?: Cenario;
}) {
  const c = scenario(inputLocal.cenario);
  const decision = await sendAfterHoursNotice(c.portas, {
    organizationId: ORG,
    conversationId: CONVERSATION,
    contactId: CONTACT,
    channelSessionId: SESSION,
    texto: inputLocal.texto,
    textoDeFeriado: inputLocal.textoDeFeriado ?? null,
    janela: WINDOW,
    agora: inputLocal.agora,
    ehFeriadoNacional: inputLocal.ehFeriadoNacional,
  });
  return { decisao: decision, enviados: c.enviados };
}

function waitField(received: string | undefined, field: string, expected: string) {
  expect({ campo: field, corpo: received }).toEqual({ campo: field, corpo: expected });
}

describe("out-of-hours notice on a national holiday (#3877)", () => {
  it("national holiday with custom text: sends holiday text, not notice", async () => {
    const { decisao: decisionLocal, enviados: sentLocal } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: true },
    });

    expect(decisionLocal).toEqual({ enviar: true, texto: NOTICE_HOLIDAY });
    expect(sentLocal).toHaveLength(1);
    waitField(sentLocal[0]?.body, "notice_feriado", NOTICE_HOLIDAY);
  });

  it("national holiday AFTER business hours: still sends holiday text", async () => {
    const { enviados: sentLocal2 } = await triggers({
      agora: ALL_SOULS_DAY_20_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: true },
    });

    waitField(sentLocal2[0]?.body, "notice_feriado", NOTICE_HOLIDAY);
  });

  it("national holiday WITHOUT custom text: today's notice, byte for byte", async () => {
    const triggerConfig = { filters: { business_hours: { ...WINDOW, notice: NOTICE } } };
    const ofConfig = readAfterHoursNoticeText(triggerConfig);
    expect(ofConfig).toBe(NOTICE);

    const { decisao: decisionLocal2, enviados: sentLocal3 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: ofConfig,
      textoDeFeriado: null,
      cenario: { feriadoHoje: true },
    });

    expect(decisionLocal2).toEqual({ enviar: true, texto: NOTICE });
    expect(sentLocal3).toHaveLength(1);

    expect(sentLocal3[0]?.body).toBe(NOTICE);
    expect(sentLocal3[0]?.body).toHaveLength(NOTICE.length);
  });

  it("business day with configured holiday text: does not leak holiday text", async () => {
    const { enviados: sentLocal4 } = await triggers({
      agora: DAY_BUSINESS_20_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: false },
    });

    expect(sentLocal4).toHaveLength(1);
    waitField(sentLocal4[0]?.body, "notice", NOTICE);
  });

  it("holiday + opted-out contact: sends nothing", async () => {
    const { decisao: decisionLocal3, enviados: sentLocal5 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: true, contato: { isBlocked: true } },
    });

    expect(decisionLocal3).toEqual({ enviar: false, motivo: "opt_out" });
    expect(sentLocal5).toHaveLength(0);
  });

  it("holiday + anonymized data subject (LGPD): sends nothing", async () => {
    const { decisao: decisionLocal4, enviados: sentLocal6 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: true, contato: { isAnonymized: true } },
    });

    expect(decisionLocal4).toEqual({ enviar: false, motivo: "titular_anonimizado" });
    expect(sentLocal6).toHaveLength(0);
  });

  it("holiday + already notified in the closed period: sends nothing", async () => {
    const { decisao: decisionLocal5, enviados: sentLocal7 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: true, jaAvisado: true },
    });

    expect(decisionLocal5).toEqual({ enviar: false, motivo: "ja_avisado_no_periodo" });
    expect(sentLocal7).toHaveLength(0);
  });

  it("holiday + pacing veto: sends nothing; holidays do not bypass anti-ban", async () => {
    const { decisao: decisionLocal6, enviados: sentLocal8 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: true, pacing: { liberado: false, motivo: "cap_diario" } },
    });

    expect(decisionLocal6).toEqual({ enviar: false, motivo: "pacing:cap_diario" });
    expect(sentLocal8).toHaveLength(0);
  });

  it("only holiday text configured: sends nothing on a business day without today's text", async () => {
    const { decisao: decisionLocal7, enviados: sentLocal9 } = await triggers({
      agora: DAY_BUSINESS_20_H,
      texto: null,
      textoDeFeriado: NOTICE_HOLIDAY,
      cenario: { feriadoHoje: false },
    });

    expect(decisionLocal7).toEqual({ enviar: false, motivo: "sem_configuracao" });
    expect(sentLocal9).toHaveLength(0);
  });

  it("turn's day fact overrides the reader: confirmed holiday sends a notice inside the window", async () => {
    const { decisao: decisionLocal8, enviados: sentLocal10 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      ehFeriadoNacional: true,
      cenario: { feriadoHoje: false },
    });

    expect(decisionLocal8).toEqual({ enviar: true, texto: NOTICE_HOLIDAY });
    expect(sentLocal10).toHaveLength(1);
  });

  it("turn's day fact overrides the reader: confirmed ordinary day sends no notice inside the window", async () => {
    const { decisao: decisionLocal9, enviados: sentLocal11 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: NOTICE,
      textoDeFeriado: NOTICE_HOLIDAY,
      ehFeriadoNacional: false,
      cenario: { feriadoHoje: true },
    });

    expect(decisionLocal9).toEqual({ enviar: false, motivo: "dentro_da_janela" });
    expect(sentLocal11).toHaveLength(0);
  });

  it("no notice configured: sends nothing, even on holidays", async () => {
    const { decisao: decisionLocal10, enviados: sentLocal12 } = await triggers({
      agora: ALL_SOULS_DAY_10_H,
      texto: null,
      textoDeFeriado: null,
      cenario: { feriadoHoje: true },
    });

    expect(decisionLocal10.enviar).toBe(false);
    expect(sentLocal12).toHaveLength(0);
  });
});

describe("notice_feriado in trigger_config (#3877)", () => {
  const config = (bh: Record<string, unknown>) => ({ filters: { business_hours: bh } });

  it("reads only the notice's sibling key", () => {
    const cfg = config({ ...WINDOW, notice: NOTICE, holiday_notice: NOTICE_HOLIDAY });

    expect(readAfterHoursNoticeText(cfg)).toBe(NOTICE);
    expect(readHolidayAfterHoursNoticeText(cfg)).toBe(NOTICE_HOLIDAY);
  });

  it("missing, empty, whitespace-only or wrong type: null, with nothing invented", () => {
    expect(readHolidayAfterHoursNoticeText(config({ ...WINDOW, notice: NOTICE }))).toBeNull();
    expect(readHolidayAfterHoursNoticeText(config({ ...WINDOW, holiday_notice: "" }))).toBeNull();
    expect(readHolidayAfterHoursNoticeText(config({ ...WINDOW, holiday_notice: "   " }))).toBeNull();
    expect(readHolidayAfterHoursNoticeText(config({ ...WINDOW, holiday_notice: 42 }))).toBeNull();
    expect(readHolidayAfterHoursNoticeText(null)).toBeNull();
  });

  it("respects the notice's same 1000-character cap", () => {
    const huge = "x".repeat(MAX_TEXT_LENGTH + 500);
    const read = readHolidayAfterHoursNoticeText(config({ ...WINDOW, holiday_notice: huge }));

    expect(read).toHaveLength(MAX_TEXT_LENGTH);
  });

  it("falls back to the legacy Portuguese key when the English key is absent", () => {
    const legacy = config({ ...WINDOW, notice_feriado: NOTICE_HOLIDAY });

    expect(readHolidayAfterHoursNoticeText(legacy)).toBe(NOTICE_HOLIDAY);
  });

  it("textoDoAvisoHoje selects by the day's fact without rewriting", () => {
    expect(todayNoticeText({ texto: NOTICE, textoDeFeriado: NOTICE_HOLIDAY, ehFeriadoNacional: true })).toBe(
      NOTICE_HOLIDAY,
    );
    expect(todayNoticeText({ texto: NOTICE, textoDeFeriado: NOTICE_HOLIDAY, ehFeriadoNacional: false })).toBe(NOTICE);
    expect(todayNoticeText({ texto: NOTICE, textoDeFeriado: null, ehFeriadoNacional: true })).toBe(NOTICE);
    expect(todayNoticeText({ texto: NOTICE, textoDeFeriado: "  ", ehFeriadoNacional: true })).toBe(NOTICE);
    expect(todayNoticeText({ texto: null, textoDeFeriado: NOTICE_HOLIDAY, ehFeriadoNacional: true })).toBe(
      NOTICE_HOLIDAY,
    );
  });
});
