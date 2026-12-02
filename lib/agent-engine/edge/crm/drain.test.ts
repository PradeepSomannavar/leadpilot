import { expect, it, vi } from 'vitest';
import type pg from 'pg';

import { TIPOS_DERIVAVEIS } from '@/lib/messaging/media/derivable';
import { ANCORA_ISO_8601, LOTE_DE_REABERTURA } from '@/lib/messaging/media/leitura-adiada';

import { drainTick } from './drain';

const { acordarLacoDeEventLog: wakeEventLogLoop } = vi.hoisted(() => ({ acordarLacoDeEventLog: vi.fn() }));
vi.mock('@/lib/event-log/sinal-de-trabalho', () => ({ acordarLacoDeEventLog: wakeEventLogLoop }));

const knobs = { batchSize: 10, intervalMs: 0, idleIntervalMs: 0, debounceMs: 0, reapTimeoutMs: 60000 };
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;
const event = {
  id: 'e1', organization_id: 'org1', attempts: 1,
  payload: {
    conversation_id: '11111111-1111-4111-8111-111111111111',
    contact_id: '22222222-2222-4222-8222-222222222222',
    channel_session_id: '33333333-3333-4333-8333-333333333333',
    inbound_message_id: '44444444-4444-4444-8444-444444444444',
  },
};

it("an org in ai_dispatch_mode=external marks the event done WITHOUT enqueueing a job", async () => {
  const calls: string[] = [];
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [event] };            // claim
    if (sql.includes("ai_dispatch_mode")) return { rows: [{ mode: 'external', status: 'active' }] }; // guard
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    return { rows: [] };                                                      // reaper / done
  });
  await drainTick({ query } as unknown as pg.Pool, knobs, log);

  expect(calls.some((s) => s.includes('ai_dispatch_mode'))).toBe(true);

  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});

it("a nonoperational org marks the event done WITHOUT a job before any other query", async () => {
  const calls: string[] = [];
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [event] };
    if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'suspended' }] };
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    if (sql.includes('tem_agente')) return { rows: [{ tem_agente: true, tem_roteador: false }] };
    return { rows: [] };
  });
  await drainTick({ query } as unknown as pg.Pool, knobs, log);
  expect(calls.find((s) => s.includes('ai_dispatch_mode'))).toMatch(/\bstatus\b/);
  expect(calls.some((s) => s.includes('is_group')), 'parou antes de ler a conversa').toBe(false);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});

const audioEvent = (createdAgoMs: number) => ({
  ...event,
  created_at: new Date(Date.now() - createdAgoMs).toISOString(),
});

function fakePool(
  msgRow: { type: string; media_derived_status: string | null; quando?: string },
  calls: string[],
  capability: { tem_agente: boolean; tem_roteador: boolean } = { tem_agente: true, tem_roteador: false },
  reopening: { rows: unknown[] } | Error = { rows: [] },
  params: unknown[][] = [],

  agent?: Record<string, unknown>,

  hasReader = true,
) {
  const query = vi.fn().mockImplementation((sql: string, p?: unknown[]) => {
    calls.push(sql);
    params.push(p ?? []);
    if (sql.includes('as tem_leitor')) return { rows: [{ settings: {}, tem_leitor: hasReader }] };
    if (agent && sql.includes('select active_ai_agent_id')) return { rows: [{ active_ai_agent_id: 'ag1', contact_id: null }] };
    if (agent && sql.includes('a.published_version_id') && sql.includes('a.id = $2')) return { rows: [agent] };
    if (sql.includes('returning e.id')) return { rows: [audioEvent(Number(process.env.__ESPERA__ ?? 0))] };
    if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'active' }] };
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    if (sql.includes('tem_agente')) return { rows: [capability] };
    if (sql.includes('derivacao_adiada')) {
      if (reopening instanceof Error) throw reopening;
      return reopening;
    }
    if (sql.includes('media_derived_status')) {

      const types = (p?.[2] as string[] | undefined) ?? [...TIPOS_DERIVAVEIS];
      if (!types.includes(msgRow.type)) return { rows: [] };
      const when =
        msgRow.quando ?? new Date(Date.now() - Number(process.env.__ESPERA__ ?? 0)).toISOString();
      return { rows: [{ ...msgRow, quando: when }] };
    }
    return { rows: [] };
  });
  return { query } as unknown as pg.Pool;
}

it("audio awaiting transcription DEFERS the turn without enqueueing a job", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '1000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: null }, calls), knobs, log);
  expect(calls.some((s) => /as\s+quando/.test(s))).toBe(true);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'pending'") && s.includes('next_attempt_at'))).toBe(true);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(false);
});

it("audio awaiting transcription WAKES the event_log loop: the first case penalized by the 60s backoff", async () => {
  wakeEventLogLoop.mockClear();
  process.env.__ESPERA__ = '1000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: null }, []), knobs, log);
  expect(wakeEventLogLoop).toHaveBeenCalledOnce();
});

it("ALREADY transcribed audio does NOT wake the loop: no pending derivation", async () => {
  wakeEventLogLoop.mockClear();
  process.env.__ESPERA__ = '1000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: 'ready' }, []), knobs, log);
  expect(wakeEventLogLoop).not.toHaveBeenCalled();
});

it("derivation stuck beyond the cap does NOT wake the loop: the turn already proceeded without text", async () => {
  wakeEventLogLoop.mockClear();
  process.env.__ESPERA__ = '150000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: null }, []), knobs, log);
  expect(wakeEventLogLoop).not.toHaveBeenCalled();
});

it("ALREADY transcribed audio proceeds normally", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '1000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: 'ready' }, calls), knobs, log);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("derivation stuck beyond the cap proceeds WITHOUT text instead of leaving the customer waiting", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '150000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: null }, calls), knobs, log);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("photo + text question: media waiting checks the CONVERSATION, not the event id", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '1000';

  await drainTick(fakePool({ type: 'image', media_derived_status: null }, calls), knobs, log);

  const mediaQuery = calls.find((s) => /as\s+quando/.test(s) && s.includes('conversation_id'));
  expect(mediaQuery, 'a espera precisa consultar a conversa').toBeDefined();


  expect(mediaQuery).not.toMatch(/and\s+id\s*=\s*\$/);

  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'pending'"))).toBe(true);
});

it("media waiting anchors on created_at (not sent_at) and only counts media with media_url", async () => {
  const calls: string[] = [];
  const params: unknown[][] = [];
  process.env.__ESPERA__ = '1000';
  await drainTick(
    fakePool({ type: 'image', media_derived_status: null }, calls, undefined, undefined, params),
    knobs, log,
  );
  const waitIndex = calls.findIndex((s) => /as\s+quando/.test(s));
  const mediaQuery = calls[waitIndex] ?? '';
  expect(mediaQuery).toMatch(
    /case\s+when\s+coalesce\(metadata->>'derivacao_pedida_em',\s*''\)\s+!~\s+\$4\s+then\s+created_at/,
  );
  expect(mediaQuery).toMatch(
    /when\s+\(metadata->>'derivacao_pedida_em'\)::timestamptz\s+>\s+now\(\)\s+then\s+created_at/,
  );
  expect(mediaQuery).toMatch(/end\s+as\s+quando/);
  expect(params[waitIndex]?.[3]).toBe(ANCORA_ISO_8601);
  expect(mediaQuery).toMatch(/order by quando desc/);
  expect(mediaQuery).not.toMatch(/sent_at/);
  expect(mediaQuery).toMatch(/media_url\s+is\s+not\s+null/);
});

it.each([
  ['2026-10-31T18:01:00.123456+00:00', true],
  ['2026-10-31T18:01:00+00:00', true],
  ['2026-10-31T15:01:00.5-03:00', true],
  ['2026-10-31T23:31:00.1+05:30', true],
  ['2026-10-31T18:01:00Z', true],
  ['2028-02-29T10:00:00+00:00', true],
  ['2000-02-29T10:00:00+00:00', true],
  ['2026-02-29T10:00:00+00:00', false],
  ['2026-02-30T10:00:00+00:00', false],
  ['2026-04-31T10:00:00+00:00', false],
  ['2026-13-01T10:00:00+00:00', false],
  ['2026-10-31T24:00:00+00:00', false],
  ['2026-10-31T18:01:00', false],
  ['2026-10-31', false],
  ['infinity', false],
  ['now', false],
  ['lixo', false],
  ['', false],
  ["2026-10-31T18:01:00+00:00'; drop table messages; --", false],
])("does anchor %j match the pattern? %s", (text, matches) => {
  expect(new RegExp(ANCORA_ISO_8601).test(text)).toBe(matches);
});

it("deferred photo: the reading turn requests conversation reading and DEFERS", async () => {
  const calls: string[] = [];
  const params: unknown[][] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(

      { type: 'image', media_derived_status: null, quando: new Date().toISOString() },
      calls,
      { tem_agente: true, tem_roteador: false },
      { rows: [{ emit_event: 'ev-novo' }] },
      params,
    ),
    knobs,
    log,
  );
  const gateIndex = calls.findIndex((s) => s.includes('tem_agente'));
  const reopenIndex = calls.findIndex((s) => s.includes('derivacao_adiada'));
  expect(reopenIndex, 'a reabertura não rodou').toBeGreaterThan(-1);
  expect(reopenIndex, 'a reabertura tem de vir DEPOIS do portão de quem atende').toBeGreaterThan(gateIndex);

  expect(params[reopenIndex]).toEqual([event.organization_id, event.payload.conversation_id, LOTE_DE_REABERTURA, null]);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'pending'") && s.includes('next_attempt_at'))).toBe(true);
});

const ownerVersion = (extra: Record<string, unknown>) => ({
  agent_id: 'ag1', version_id: 'v1', agent_name: 'Recepção', system_prompt: 'x', provider: 'anthropic',
  model: 'claude-sonnet-4-6', max_steps: 10, history_message_window: 20, history_token_window: 8000,
  inbound_debounce_ms: null, multimodal_input: true, image_vision_enabled: true, ...extra,
});

it("an agent without vision in a company without readers does not reopen; the deferred photo does not hold the turn", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(
      { type: 'image', media_derived_status: 'skipped', quando: new Date().toISOString() },
      calls,
      { tem_agente: true, tem_roteador: false },
      { rows: [{ emit_event: 'ev-novo' }] },
      [],
      ownerVersion({ image_vision_enabled: false }),
      false,
    ),
    knobs,
    log,
  );
  expect(calls.some((s) => s.includes('as tem_leitor')), 'o não do agente tem de consultar a empresa').toBe(true);
  expect(calls.some((s) => s.includes('derivacao_adiada')), 'pediu visão sem ninguém que a leia').toBe(false);
  expect(calls.some((s) => s.includes('job_queue')), 'o turno ficou segurado pela foto adiada').toBe(true);
});

it("an agent without vision in a company with readers reopens the usual batch and waits for possible routing", async () => {
  const calls: string[] = [];
  const params: unknown[][] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(
      { type: 'image', media_derived_status: null, quando: new Date().toISOString() },
      calls,
      { tem_agente: true, tem_roteador: true },
      { rows: [{ emit_event: 'ev-novo' }] },
      params,
      ownerVersion({ image_vision_enabled: false, history_message_window: 37 }),
      true,
    ),
    knobs,
    log,
  );
  const reopenIndex = calls.findIndex((s) => s.includes('derivacao_adiada'));
  expect(reopenIndex, 'o agente que vê, escolhido depois, ficaria sem a descrição').toBeGreaterThan(-1);
  expect(params[reopenIndex]).toEqual([event.organization_id, event.payload.conversation_id, LOTE_DE_REABERTURA, null]);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
});

it("a photo ALREADY being described holds the turn even without conversation-agent vision (receipt + \"already paid\")", async () => {
  const calls: string[] = [];
  const params: unknown[][] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(
      { type: 'image', media_derived_status: 'pending', quando: new Date().toISOString() },
      calls,
      { tem_agente: true, tem_roteador: true },
      { rows: [] },
      params,
      ownerVersion({ image_vision_enabled: false }),
    ),
    knobs,
    log,
  );
  const waitIndex = calls.findIndex((s) => /as\s+quando/.test(s));
  expect(waitIndex).toBeGreaterThan(-1);
  expect(params[waitIndex]?.[2], 'a espera tirou a foto da lista').toEqual([...TIPOS_DERIVAVEIS]);
  expect(calls.some((s) => s.includes('job_queue')), 'o turno saiu sem a descrição que estava chegando').toBe(false);
});

it("no resolved agent (router-only number) and no company reader: does not reopen", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(
      { type: 'image', media_derived_status: 'skipped', quando: new Date().toISOString() },
      calls,
      { tem_agente: false, tem_roteador: true },
      { rows: [{ emit_event: 'ev-novo' }] },
      [],
      undefined,
      false,
    ),
    knobs,
    log,
  );
  expect(calls.some((s) => s.includes('as tem_leitor'))).toBe(true);
  expect(calls.some((s) => s.includes('derivacao_adiada')), 'pagou visão sem ninguém que a leia').toBe(false);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("control: the same agent with the option enabled reopens up to ITS history window and waits", async () => {
  const calls: string[] = [];
  const params: unknown[][] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(
      { type: 'image', media_derived_status: null, quando: new Date().toISOString() },
      calls,
      { tem_agente: true, tem_roteador: false },
      { rows: [{ emit_event: 'ev-novo' }] },
      params,
      ownerVersion({ image_vision_enabled: true, history_message_window: 37 }),
    ),
    knobs,
    log,
  );
  const reopenIndex = calls.findIndex((s) => s.includes('derivacao_adiada'));
  expect(reopenIndex).toBeGreaterThan(-1);
  expect(params[reopenIndex]).toEqual([event.organization_id, event.payload.conversation_id, 37, null]);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
});

it("an agent without image vision still waits for AUDIO", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '1000';
  await drainTick(
    fakePool({ type: 'audio', media_derived_status: null }, calls, undefined, undefined, [],
      ownerVersion({ image_vision_enabled: false })),
    knobs,
    log,
  );
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'pending'") && s.includes('next_attempt_at'))).toBe(true);
});

it("control: without an available agent nothing reopens (reopening follows the gate)", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(plainText, calls, { tem_agente: false, tem_roteador: false }),
    knobs, log,
  );
  expect(calls.some((s) => s.includes('derivacao_adiada'))).toBe(false);
});

it("control: reopening failed — the turn follows the normal flow", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(plainText, calls, { tem_agente: true, tem_roteador: false }, new Error('deadlock detected')),
    knobs, log,
  );
  expect(calls.some((s) => s.includes('derivacao_adiada'))).toBe(true);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("skipped media (video reading disabled) proceeds without waiting", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '1000';
  await drainTick(fakePool({ type: 'video', media_derived_status: 'skipped' }, calls), knobs, log);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("audio waiting 90s (#530 window of 45s–120s) remains DEFERRED, not dispatched without text", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '90000';
  await drainTick(fakePool({ type: 'audio', media_derived_status: null }, calls), knobs, log);
  expect(calls.some((s) => /as\s+quando/.test(s))).toBe(true);

  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);

  expect(calls.some((s) => s.includes("status = 'pending'") && s.includes('next_attempt_at'))).toBe(true);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(false);
});

it("a text message waits for nothing", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(fakePool({ type: 'text', media_derived_status: null }, calls), knobs, log);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("coalescing excludes held jobs (held_run_after): a dead session cannot capture a new message", async () => {
  process.env.__ESPERA__ = '0';
  const debounceKnobs = { ...knobs, debounceMs: 500 };
  const calls: string[] = [];
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [audioEvent(0)] };
    if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'active' }] };
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    if (sql.includes('tem_agente')) return { rows: [{ tem_agente: true, tem_roteador: false }] };
    if (sql.includes('media_derived_status')) return { rows: [{ type: 'text', media_derived_status: null }] };


    if (sql.includes('select id from job_queue')) return { rows: [] };
    if (sql.includes('insert into job_queue')) return { rows: [{ id: 'job-novo' }] };
    return { rows: [] };
  });
  await drainTick({ query } as unknown as pg.Pool, debounceKnobs, log);

  const coalescing = calls.find((s) => s.includes('select id, payload from job_queue'));
  expect(coalescing, 'a query de coalescência deveria ter rodado').toBeTruthy();
  expect(coalescing).toContain('held_run_after');

  expect(calls.some((s) => s.includes('insert into job_queue'))).toBe(true);
});


const plainText = { type: 'text', media_derived_status: null };

it("without a published agent or router, the turn is skipped BEFORE any spending", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(plainText, calls, { tem_agente: false, tem_roteador: false }),
    knobs, log,
  );
  expect(calls.some((s) => s.includes('tem_agente'))).toBe(true);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});

it("with a published agent, the turn proceeds", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(plainText, calls, { tem_agente: true, tem_roteador: false }),
    knobs, log,
  );
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("without an agent BUT with a resolving router, the turn proceeds (generic path preserved)", async () => {
  const calls: string[] = [];
  process.env.__ESPERA__ = '0';
  await drainTick(
    fakePool(plainText, calls, { tem_agente: false, tem_roteador: true }),
    knobs, log,
  );
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

function eligibilityPool(
  calls: string[],
  opts: {
    ultimaInboundId?: string;
    aiGate?: string | null;
    aiGateMode?: string | null;
    aiTestPhoneNumbers?: string[];
    phoneNumber?: string | null;
    aiAuthorizedAt?: string | null;
    forceHuman?: boolean;
    assigneeKind?: string | null;
    orgStatus?: string | null;
  } = {},
) {
  const inboundId = '44444444-4444-4444-8444-444444444444';
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [{ ...event, created_at: new Date().toISOString() }] };
    if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'active' }] };
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    if (sql.includes('tem_agente')) return { rows: [{ tem_agente: true, tem_roteador: false }] };
    if (sql.includes("direction = 'inbound'")) {
      return { rows: [{ id: opts.ultimaInboundId ?? inboundId }] };
    }
    if (sql.includes('channel_metadata')) {
      return {
        rows: [
          {
            channel_metadata: {
              ai_gate: opts.aiGate ?? null,
              ai_gate_mode: opts.aiGateMode ?? null,
              ai_test_phone_numbers: opts.aiTestPhoneNumbers ?? [],
            },
            force_human: opts.forceHuman ?? false,
            assignee_kind: opts.assigneeKind ?? 'ai',
            bot_silenced_until: null,
            ai_authorized_at: opts.aiAuthorizedAt ?? null,
            phone_number: opts.phoneNumber ?? null,
            org_status: opts.orgStatus === undefined ? 'active' : opts.orgStatus,
          },
        ],
      };
    }
    if (sql.includes('media_derived_status')) return { rows: [{ type: 'text', media_derived_status: null }] };
    return { rows: [] };
  });
  return { query } as unknown as pg.Pool;
}

it("an event superseded by a newer inbound skips the turn without a job or spending", async () => {
  const calls: string[] = [];
  await drainTick(eligibilityPool(calls, { ultimaInboundId: 'outra-mensagem-mais-nova' }), knobs, log);
  expect(calls.some((s) => s.includes("direction = 'inbound'"))).toBe(true);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});

it("gate: a nonoperational organization at eligibility reading skips the turn without a job", async () => {
  const calls: string[] = [];
  await drainTick(eligibilityPool(calls, { orgStatus: 'suspended' }), knobs, log);
  const query = calls.find((s) => s.includes('channel_metadata'));
  expect(query, 'a consulta de elegibilidade não rodou').toBeDefined();
  expect(query).toMatch(/join organizations o on o\.id = cv\.organization_id/);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
});

it("gate 'allowlist' + UNAUTHORIZED contact: skips the turn without a job or spending", async () => {
  const calls: string[] = [];
  await drainTick(eligibilityPool(calls, { aiGate: 'allowlist', aiAuthorizedAt: null }), knobs, log);
  expect(calls.some((s) => s.includes('channel_metadata'))).toBe(true);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});

it("before go-live, a test number proceeds and an authorized contact outside the list stops", async () => {
  const allowedCalls: string[] = [];
  await drainTick(
    eligibilityPool(allowedCalls, {
      aiGate: 'allowlist',
      aiGateMode: 'pre_go_live',
      aiTestPhoneNumbers: ['+5585987654321'],
      phoneNumber: '+5585987654321',
    }),
    knobs,
    log,
  );
  expect(allowedCalls.some((s) => s.includes('job_queue'))).toBe(true);

  const blockedCalls: string[] = [];
  await drainTick(
    eligibilityPool(blockedCalls, {
      aiGate: 'allowlist',
      aiGateMode: 'pre_go_live',
      aiTestPhoneNumbers: ['+5585987654321'],
      phoneNumber: '+5585987654000',
      aiAuthorizedAt: new Date().toISOString(),
    }),
    knobs,
    log,
  );
  expect(blockedCalls.some((s) => s.includes('job_queue'))).toBe(false);
});

it("gate 'allowlist' + contact authorized now: turn proceeds", async () => {
  const calls: string[] = [];
  await drainTick(
    eligibilityPool(calls, { aiGate: 'allowlist', aiAuthorizedAt: new Date().toISOString() }),
    { ...knobs, allowlistTtlMs: 21 * 24 * 60 * 60 * 1000 },
    log,
  );
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("gate 'allowlist' + EXPIRED authorization (outside TTL): turn skipped", async () => {
  const calls: string[] = [];
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
  await drainTick(
    eligibilityPool(calls, { aiGate: 'allowlist', aiAuthorizedAt: old }),
    { ...knobs, allowlistTtlMs: 21 * 24 * 60 * 60 * 1000 },
    log,
  );
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
  expect(calls.some((s) => s.includes("status = 'done'"))).toBe(true);
});

it("gate 'open' (default): an unauthorized contact is NOT blocked (current behavior)", async () => {
  const calls: string[] = [];
  await drainTick(eligibilityPool(calls, { aiGate: null, aiAuthorizedAt: null }), knobs, log);
  expect(calls.some((s) => s.includes('job_queue'))).toBe(true);
});

it("gate 'allowlist' + force_human: turn skipped even with authorization", async () => {
  const calls: string[] = [];
  await drainTick(
    eligibilityPool(calls, {
      aiGate: 'allowlist',
      aiAuthorizedAt: new Date().toISOString(),
      forceHuman: true,
    }),
    knobs,
    log,
  );
  expect(calls.some((s) => s.includes('job_queue'))).toBe(false);
});

it("anti-backlog: orders the last inbound by coalesce(sent_at, created_at), not id alone", async () => {
  const calls: string[] = [];
  await drainTick(eligibilityPool(calls), knobs, log);
  const lastQuery = calls.find((s) => s.includes("direction = 'inbound'"));
  expect(lastQuery).toBeDefined();
  expect(lastQuery).toContain('coalesce(sent_at, created_at) desc');
  expect(lastQuery).not.toContain('nulls last');
});

it("#2729: a group only passes the engine guard when its group setting allows AI", async () => {
  const calls = async (group: { is_group: boolean; ia_responde: boolean | null }) => {
    const calls: string[] = [];
    const query = (sql: string) => {
      calls.push(sql);
      if (sql.includes('returning e.id')) return { rows: [event] };
      if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'active' }] };
      if (sql.includes('is_group')) return { rows: [group] };
      if (sql.includes('tem_agente')) return { rows: [{ tem_agente: true, tem_roteador: false }] };
      return { rows: [] };
    };
    await drainTick({ query } as unknown as pg.Pool, knobs, log);
    return calls;
  };

  const disabled = await calls({ is_group: true, ia_responde: false });
  expect(
    disabled.some((s) => s.includes('tem_agente')),
    'chave desligada: o grupo tem de ser pulado antes da capacidade da sessão',
  ).toBe(false);

  const nullValue = await calls({ is_group: true, ia_responde: null });
  expect(nullValue.some((s) => s.includes('tem_agente'))).toBe(false);

  const enabled = await calls({ is_group: true, ia_responde: true });
  expect(
    enabled.some((s) => s.includes('tem_agente')),
    'chave ligada: a guarda abre e o turno segue o caminho normal',
  ).toBe(true);

  const individual = await calls({ is_group: false, ia_responde: null });
  expect(individual.some((s) => s.includes('tem_agente'))).toBe(true);
});

it("#3688: an enqueued turn WAKES the queue loop", async () => {
  process.env.__ESPERA__ = '0';
  const calls: string[] = [];
  const wakeQueue = vi.fn();


  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [event] };
    if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'active' }] };
    if (sql.includes('is_group')) return { rows: [{ is_group: false }] };
    if (sql.includes('tem_agente')) return { rows: [{ tem_agente: true, tem_roteador: false }] };
    if (sql.includes('insert into job_queue')) return { rows: [{ id: 'job-novo' }] };
    return { rows: [] };
  });
  await drainTick({ query } as unknown as pg.Pool, { ...knobs, acordarFila: wakeQueue }, log);

  expect(calls.some((s) => s.includes('insert into job_queue')), 'nada foi enfileirado').toBe(true);
  expect(wakeQueue).toHaveBeenCalledTimes(1);
});

it("#3688: an event consumed WITHOUT a job does not wake the queue", async () => {
  process.env.__ESPERA__ = '0';
  const calls: string[] = [];
  const wakeQueue = vi.fn();

  await drainTick(
    fakePool(plainText, calls, { tem_agente: false, tem_roteador: false }),
    { ...knobs, acordarFila: wakeQueue },
    log,
  );

  expect(calls.some((s) => s.includes('insert into job_queue'))).toBe(false);
  expect(wakeQueue, 'acordar sem job novo devolveria a fila ao ritmo curto').not.toHaveBeenCalled();
});




const WINDOW_NOW = new Date('2026-07-28T01:11:00Z');
const OPENED_BY_WINDOW = {
  adiado_por_janela: { tipo: 'resposta', abertura: '2026-07-29T10:00:00.000Z', janela: '7h-22h' },
};

function windowPool(
  response: [number, number],
  candidateItem: { id: string; payload: unknown } | null,
): { pool: pg.Pool; chamadas: string[] } {
  const calls: string[] = [];
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    if (sql.includes('returning e.id')) return { rows: [audioEvent(0)] };
    if (sql.includes('ai_dispatch_mode')) return { rows: [{ mode: null, status: 'active' }] };
    if (sql.includes('is_group')) return { rows: [{ is_group: false, ia_responde: null }] };
    if (sql.includes('tem_agente')) return { rows: [{ tem_agente: true, tem_roteador: false }] };
    if (sql.includes('media_derived_status')) return { rows: [] };
    if (sql.includes('k.resposta_start_hour')) {
      return {
        rows: [
          {
            resposta_start_hour: response[0],
            resposta_end_hour: response[1],
            timezone: 'America/Sao_Paulo',
            org_timezone: null,
          },
        ],
      };
    }
    if (sql.includes('select id, payload from job_queue')) return { rows: candidateItem ? [candidateItem] : [] };
    if (sql.includes('update job_queue')) return { rows: [{ id: candidateItem?.id }], rowCount: 1 };
    if (sql.includes('insert into job_queue')) return { rows: [{ id: 'job-novo' }] };
    return { rows: [] };
  });
  return { pool: { query } as unknown as pg.Pool, chamadas: calls };
}

it("#3383 scenario A: window open for 0h–24h — the new message does NOT join the deferred job, which wakes", async () => {
  process.env.__ESPERA__ = '0';
  const { pool, chamadas: calls } = windowPool([0, 24], { id: 'job-adiado', payload: OPENED_BY_WINDOW });
  const localLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  await drainTick(pool, { ...knobs, debounceMs: 500, clock: () => WINDOW_NOW }, localLog as never);


  const wake = calls.find((s) => s.includes('update job_queue'));
  expect(wake, 'o job adiado tinha de ser acordado para não dormir até o horário velho').toBeTruthy();
  expect(wake).toContain('run_after = now()');
  expect(wake, 'idempotência: só pendente e só futuro — running nunca re-arma').toContain("status = 'pending'");
  expect(wake).toContain('run_after > now()');
  expect(wake).toContain('adiado_por_janela');

  expect(calls.some((s) => s.includes('insert into job_queue')), 'mensagem nova ganha job próprio').toBe(true);
  expect(
    localLog.info.mock.calls.some((c) => String(c[0]).includes('não recebe carona')),
    'o drain tem de registrar a recusa da carona',
  ).toBe(true);
});

it("#3383 scenario B: 22h11 with a closed 7h–22h window — the message still joins the job (zero regression)", async () => {
  process.env.__ESPERA__ = '0';
  const { pool, chamadas: calls } = windowPool([7, 22], { id: 'job-adiado', payload: OPENED_BY_WINDOW });
  const localLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  await drainTick(pool, { ...knobs, debounceMs: 500, clock: () => WINDOW_NOW }, localLog as never);


  expect(calls.some((s) => s.includes('update job_queue')), 'janela fechada = ninguém mexe no job').toBe(false);

  expect(calls.some((s) => s.includes('insert into job_queue')), 'sem job novo: a mensagem é carona').toBe(false);
  expect(
    localLog.info.mock.calls.some((c) => String(c[0]).includes('rajada coalescida em job pendente')),
  ).toBe(true);
});

it("#3383: opening the window does not dismantle normal coalescing; only the DEFERRED job is released", async () => {
  process.env.__ESPERA__ = '0';
  const { pool, chamadas: calls } = windowPool([0, 24], {
    id: 'job-de-debounce',
    payload: { conversation_id: '11111111-1111-4111-8111-111111111111' },
  });
  const localLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  await drainTick(pool, { ...knobs, debounceMs: 500, clock: () => WINDOW_NOW }, localLog as never);

  expect(calls.some((s) => s.includes('update job_queue')), 'job sem rastro de adiamento não é acordado').toBe(false);
  expect(calls.some((s) => s.includes('insert into job_queue')), 'mensagens juntas seguem virando UM job').toBe(false);
  expect(
    localLog.info.mock.calls.some((c) => String(c[0]).includes('rajada coalescida em job pendente')),
  ).toBe(true);
});
