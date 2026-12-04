import { describe, expect, it } from 'vitest';

import {
  claimsBooking,
  evaluateAppointmentTimes,
  collectToolEvidence,
  mentionedTimes,
  bookedSuccessfully,
  type CalendarTimes,
} from './horario-da-agenda';

const TIMEZONE = 'America/Sao_Paulo';

const NOW = new Date('2026-10-27T22:17:00Z');

const base = (p: Partial<CalendarTimes> = {}): CalendarTimes => ({
  ativo: true,
  fuso: TIMEZONE,
  livres: [],
  doContato: [],
  marcouNesteTurno: false,
  vetosAnteriores: 0,
  ...p,
});

describe('horariosCitados', () => {
  it("associates each time with the nearest preceding date", () => {
    const c = mentionedTimes('📅 Terça, 03/11: 9h, 9h15 · noite 19h 📅 Quarta, 04/11: 10:30', NOW, TIMEZONE);
    expect(c.map((x) => x.rotulo)).toEqual(['03/11 9h', '03/11 9h15', '03/11 19h', '04/11 10h30']);
    expect(new Date(c[1]!.instante).toISOString()).toBe('2026-11-03T12:15:00.000Z');
  });

  it("scheduling message: time on the line below the only date", () => {
    const c = mentionedTimes('📅 terça-feira, 03/11\n🕒 11:00\n💻 Google Meet', NOW, TIMEZONE);
    expect(c.map((x) => x.rotulo)).toEqual(['03/11 11h']);
  });

  it("without a DD/MM date there is nothing to check", () => {
    expect(mentionedTimes('Tenho às 9h15 na terça', NOW, TIMEZONE)).toEqual([]);
  });

  it("January mentioned in October means next year", () => {
    const [c] = mentionedTimes('📅 05/01: 9h', NOW, TIMEZONE);
    expect(new Date(c!.instante).getUTCFullYear()).toBe(2027);
  });
});

describe('afirmaQueMarcou', () => {
  it.each([
    'Ótimo, Lorenzo! Sua teleconsulta com o Dr. Fillipe Agra está agendada: 📅 terça-feira, 03/11',
    'Tudo certo, Renan! Sua teleconsulta com o Dr. Fillipe Agra está confirmada',
    'Sua consulta ficou marcada para quinta.',
  ])("recognizes confirmation: %s", (t) => expect(claimsBooking(t)).toBe(true));

  it.each([
    'Ótimo, vou reservar terça, 03/11, às 11h para você.',
    'Sua consulta ainda não está confirmada.',
    'As próximas datas disponíveis para teleconsulta são: 03/11 11h',
  ])("does not mistake this for confirmation: %s", (t) => expect(claimsBooking(t)).toBe(false));
});

describe('avaliarHorarios', () => {
  const THALES =
    'As próximas datas disponíveis para teleconsulta são: 📅 Terça, 03/11: 9h, 9h15, 10h, 11h';
  const AVAILABLE_0311 = ['2026-11-03T14:00:00.000Z'];

  it("Thales case: vetoes times absent from search results", () => {
    const v = evaluateAppointmentTimes(THALES, NOW, base({ livres: AVAILABLE_0311 }));
    expect(v.pass).toBe(false);
    if (!v.pass) {
      expect(v.code).toBe('horario_sem_fonte');
      expect(v.reason).toContain('03/11 9h, 03/11 9h15, 03/11 10h');
      expect(v.reason).not.toContain('11h,');
    }
  });

  it("a list copied from search passes", () => {
    expect(evaluateAppointmentTimes('📅 Terça, 03/11: 11h', NOW, base({ livres: AVAILABLE_0311 })).pass).toBe(true);
  });

  it("Lorenzo case: scheduled confirmation without a recorded booking is vetoed", () => {
    const t = 'Ótimo, Lorenzo! Sua teleconsulta está agendada: 📅 terça-feira, 03/11 🕒 11:00';
    const v = evaluateAppointmentTimes(t, NOW, base({ livres: AVAILABLE_0311 }));
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.code).toBe('agenda_confirmou_sem_marcar');
  });

  it("confirmation after successful booking passes", () => {
    const t = 'Pronto, Lorenzo! Sua teleconsulta está agendada: 📅 terça-feira, 03/11 🕒 11:00';
    expect(
      evaluateAppointmentTimes(t, NOW, base({ marcouNesteTurno: true, doContato: ['2026-11-03T14:00:00Z'] })).pass,
    ).toBe(true);
  });

  it("a reminder of the patient existing appointment passes", () => {
    const t = 'Sua teleconsulta está confirmada: 📅 quinta, 29/10 🕒 10h';
    expect(evaluateAppointmentTimes(t, NOW, base({ doContato: ['2026-10-29T13:00:00Z'] })).pass).toBe(true);
  });

  it("confirming a different date from the existing appointment is vetoed", () => {
    const t = 'Sua teleconsulta está confirmada: 📅 quinta, 29/10 🕒 11h';
    expect(evaluateAppointmentTimes(t, NOW, base({ doContato: ['2026-10-29T13:00:00Z'] })).pass).toBe(false);
  });

  it("on the third attempt, guidance requests a team handoff", () => {
    const v = evaluateAppointmentTimes(THALES, NOW, base({ livres: AVAILABLE_0311, vetosAnteriores: 2 }));
    expect(!v.pass && v.reason).toContain('Say "I\'ll ask the team to finish it and they\'ll get back to you here." and call the tool to hand over to a human.');
  });

  it("disabled guard does nothing", () => {
    expect(evaluateAppointmentTimes(THALES, NOW, undefined).pass).toBe(true);
    expect(evaluateAppointmentTimes(THALES, NOW, base({ ativo: false })).pass).toBe(true);
  });
});

describe("reading tool results", () => {
  it("collects top-level `horarios[].inicio` from any wrapper", () => {
    expect(
      collectToolEvidence({ horarios: [{ inicio: '2026-11-03T14:00:00.000Z', quando: 'ter 03/11 11:00' }] }).livres,
    ).toEqual(['2026-11-03T14:00:00.000Z']);
    expect(
      collectToolEvidence({ content: [{ type: 'text', text: '{"horarios":[{"inicio":"2026-11-04T12:30:00Z"}]}' }] })
        .livres,
    ).toEqual(['2026-11-04T12:30:00Z']);
    const booked = collectToolEvidence(
      JSON.stringify({ marcado: true, compromisso: { starts_at: '2026-11-03T14:00:00Z' } }),
    );
    expect(booked).toMatchObject({ marcou: true, marcados: ['2026-11-03T14:00:00Z'], livres: [] });
  });

  it("a rejected booking does not count as booked", () => {
    expect(bookedSuccessfully({ marcado: true, compromisso: { id: 'x' } })).toBe(true);
    expect(bookedSuccessfully({ marcado: false, motivo: 'slot_taken' })).toBe(false);
    expect(bookedSuccessfully('erro')).toBe(false);
  });

  it("busy find_and_book: offering a returned `horarios` item passes", () => {
    const result = {
      horarios: [
        { inicio: '2026-11-03T13:00:00.000Z', fim: '2026-11-03T13:15:00.000Z', quando: 'ter 03/11 10:00' },
      ],
      total_de_horarios: 1,
      ha_mais: false,
      fuso_da_regra: TIMEZONE,
      marcado: false,
      motivo: 'horario_indisponivel',
      mensagem: '11:00 não está livre em 2026-11-03, e NADA foi marcado. Ofereça ao cliente uma das opções de `horarios`.',
    };
    const c = collectToolEvidence(result);
    expect(c.marcou).toBe(false);
    expect(c.marcados).toEqual([]);
    expect(evaluateAppointmentTimes('Tenho 03/11 às 10h, pode ser?', NOW, base({ livres: c.livres }))).toEqual({
      pass: true,
    });
  });


  it("servico.horarios with disponivel:false does not approve the busy slot", () => {
    const result = {
      horarios: [{ inicio: '2026-11-03T13:00:00.000Z', quando: 'ter 03/11 10:00' }],
      fuso_da_regra: TIMEZONE,
      servico: {
        modo: 'individual',
        horarios: [
          { inicio: '2026-11-03T13:00:00.000Z', disponivel: true },
          { inicio: '2026-11-03T14:15:00.000Z', disponivel: false, motivo: 'lotado' },
        ],
      },
    };
    const c = collectToolEvidence(result);
    expect(c.livres).toEqual(['2026-11-03T13:00:00.000Z']);
    const v = evaluateAppointmentTimes('Tenho 03/11 às 11h15', NOW, base({ livres: c.livres }));
    expect(v.pass).toBe(false);
    if (!v.pass) expect(v.code).toBe('horario_sem_fonte');
  });
});
