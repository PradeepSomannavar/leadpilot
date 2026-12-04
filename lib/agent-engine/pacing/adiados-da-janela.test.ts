import { expect, it, vi } from 'vitest';
import type pg from 'pg';

import {
  adiadoPelaJanelaDeResposta,
  adiadoPorJanela,
  janelaDeRespostaAberta,
  soltarAdiadoPelaJanela,
  soltarAdiadosDaSessao,
} from './adiados-da-janela';

const ORG = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';

const AT_22H11 = new Date('2026-07-28T01:11:00Z');


function knobsRow(replyStartHour: number | null, replyEndHour: number | null) {
  return {
    throttle_ms: null,
    jitter_max_ms: null,
    window_start_hour: null,
    window_end_hour: null,
    resposta_start_hour: replyStartHour,
    resposta_end_hour: replyEndHour,
    atraso_notar_ms: null,
    ms_por_caractere: null,
    atraso_minimo_ms: null,
    atraso_maximo_ms: null,
    allow_sunday: null,
    prospeccao_dias: null,
    timezone: 'America/Sao_Paulo',
    warmup_daily_caps: null,
    number_activated_at: null,
    org_timezone: null,
  };
}


function fakePool(opts: { row?: unknown; leituraFalha?: boolean } = {}) {
  const calls: string[] = [];
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('k.resposta_start_hour')) {
      if (opts.leituraFalha) throw new Error('banco indisponível');
      return { rows: opts.row === undefined ? [] : [opts.row], rowCount: 1 };
    }
    if (sql.includes('update job_queue')) return { rows: [{ id: 'job-1' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as unknown as pg.Pool, chamadas: calls };
}



it("adiadoPorJanela records type, opening and window in the rescheduleJob payloadPatch key", () => {
  const trace = adiadoPorJanela({
    tipo: 'resposta',
    abertura: '2026-07-29T10:00:00.000Z',
    janela: '7h-22h',
  });
  expect(trace).toEqual({
    adiado_por_janela: { tipo: 'resposta', abertura: '2026-07-29T10:00:00.000Z', janela: '7h-22h' },
  });
});

it("adiadoPelaJanelaDeResposta only accepts the REPLY WINDOW trace", () => {
  expect(adiadoPelaJanelaDeResposta({ adiado_por_janela: { tipo: 'resposta' } })).toBe(true);

  expect(adiadoPelaJanelaDeResposta({ adiado_por_janela: { tipo: 'disparo' } })).toBe(false);

  expect(adiadoPelaJanelaDeResposta({ conversation_id: 'c1' })).toBe(false);
  expect(adiadoPelaJanelaDeResposta(undefined)).toBe(false);
  expect(adiadoPelaJanelaDeResposta(null)).toBe(false);
  expect(adiadoPelaJanelaDeResposta('held_run_after')).toBe(false);
});



it("janelaDeRespostaAberta: 0h–24h is open at 22h11, 7h–22h is not", async () => {
  const open = fakePool({ row: knobsRow(0, 24) });
  expect(
    await janelaDeRespostaAberta(open.pool, {
      organizationId: ORG,
      channelSessionId: SESSION,
      agora: AT_22H11,
    }),
  ).toBe(true);

  const closed = fakePool({ row: knobsRow(7, 22) });
  expect(
    await janelaDeRespostaAberta(closed.pool, {
      organizationId: ORG,
      channelSessionId: SESSION,
      agora: AT_22H11,
    }),
  ).toBe(false);
});

it("janelaDeRespostaAberta: a failed read returns false; uncertainty cannot decide the window opened", async () => {
  const pool = fakePool({ leituraFalha: true });
  expect(
    await janelaDeRespostaAberta(pool.pool, {
      organizationId: ORG,
      channelSessionId: SESSION,
      agora: AT_22H11,
      log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never,
    }),
  ).toBe(false);
});



it("scenario C: window open for 0h–24h — PUT wakes deferred connection turns", async () => {
  const { pool, chamadas: calls } = fakePool({ row: knobsRow(0, 24) });

  const loose = await soltarAdiadosDaSessao(pool, {
    organizationId: ORG,
    channelSessionId: SESSION,
    agora: AT_22H11,
  });

  expect(loose).toBe(1);
  const update = calls.find((s) => s.includes('update job_queue'));
  expect(update, 'a reavaliação tem de existir — sem ela o job dorme até o horário velho').toBeTruthy();
  expect(update).toContain('run_after = now()');
  expect(update).toContain("status = 'pending'");
  expect(update).toContain('run_after > now()');
  expect(update).toContain('held_run_after');
  expect(update).toContain('adiado_por_janela');
  expect(update).toContain("payload ->> 'channel_session_id'");


  expect(update).not.toContain('insert');

  expect(calls.findIndex((s) => s.includes('k.resposta_start_hour'))).toBeLessThan(calls.indexOf(update as string));
});

it("scenario B: with the 7h–22h window closed at 22h11, PUT touches nobody", async () => {
  const { pool, chamadas: calls } = fakePool({ row: knobsRow(7, 22) });

  const loose = await soltarAdiadosDaSessao(pool, {
    organizationId: ORG,
    channelSessionId: SESSION,
    agora: AT_22H11,
  });

  expect(loose).toBe(0);
  expect(calls.some((s) => s.includes('update job_queue')), 'janela fechada = adiamento de hoje continua').toBe(
    false,
  );
});

it("reevaluation fails CLOSED: without knobs there is no update (PUT must not break)", async () => {
  const { pool, chamadas: calls } = fakePool({ leituraFalha: true });

  const loose = await soltarAdiadosDaSessao(pool, {
    organizationId: ORG,
    channelSessionId: SESSION,
    agora: AT_22H11,
    log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } as never,
  });

  expect(loose).toBe(0);
  expect(calls.some((s) => s.includes('update job_queue'))).toBe(false);
});



it("soltarAdiadoPelaJanela touches only FUTURE pending jobs with the trace: the SAME turn never arms twice", async () => {
  const { pool, chamadas: calls } = fakePool();

  const awakened = await soltarAdiadoPelaJanela(pool, 'job-1');

  expect(awakened).toBe(true);
  const update = calls.find((s) => s.includes('update job_queue'));
  expect(update).toContain('where id = $1');
  expect(update, 'um job que já rodou (running) não pode voltar para a frente').toContain("status = 'pending'");
  expect(update, 'já acordado = sem efeito: a segunda chamada não acha nada').toContain('run_after > now()');
  expect(update).toContain('held_run_after');
  expect(update).toContain('adiado_por_janela');
  expect(update, 'acordar é reagendar, nunca enfileirar de novo').not.toContain('insert');
});

it("without pending rows, waking returns false: nothing happened twice", async () => {
  const calls: string[] = [];
  const pool = {
    query: vi.fn().mockImplementation((sql: string) => {
      calls.push(sql);
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as pg.Pool;

  expect(await soltarAdiadoPelaJanela(pool, 'job-1')).toBe(false);
  expect(calls).toHaveLength(1);
});
