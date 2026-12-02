import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { despacharEventoWacalls } from "@/lib/wacalls/events-bridge";
import type { WacallsSessionMap } from "@/lib/wacalls/events-bridge";

import { GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const SESSION = "dddddddd-2222-4000-8000-000000000001";
const SESSION_UPSTREAM = "wacalls-sessao-recusa-bloqueado";
const CONTACT_BLOQ = "dddddddd-3333-4000-8000-000000000001";
const CONTACT_OK = "dddddddd-3333-4000-8000-000000000002";
const CONVERSATION_BLOQ = "dddddddd-4444-4000-8000-000000000001";
const CONVERSATION_OK = "dddddddd-4444-4000-8000-000000000002";
const DEAL_BLOQ = "dddddddd-6666-4000-8000-000000000001";
const DEAL_OK = "dddddddd-6666-4000-8000-000000000002";
const PHONE_BLOQ = "5511977770001";
const PHONE_OK = "5511977770002";

const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const logMudo = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Parameters<typeof despacharEventoWacalls>[3];

function dispatch(ev: Record<string, unknown>): Promise<void> {
  const cache = new Map<string, WacallsSessionMap>();
  return despacharEventoWacalls(pool, cache, JSON.stringify(ev), logMudo);
}

async function one<T extends pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T | undefined> {
  const { rows } = await pool.query<T>(text, params);
  return rows[0];
}


async function callLost(call: string, phone: string): Promise<void> {
  await dispatch({
    type: "call-status",
    sessionId: SESSION_UPSTREAM,
    id: call,
    status: "ringing",
    peer: `${phone}@s.whatsapp.net`,
    direction: "inbound",
    startedAt: Date.now(),
  });
  await dispatch({
    type: "call-ended",
    sessionId: SESSION_UPSTREAM,
    id: call,
    reason: "user_ended",
    endedAt: Date.now(),
  });
}

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.channel_sessions
      (id, organization_id, provider, wacalls_session_id, status, webhook_secret_encrypted)
      values ('${SESSION}', '${GOV_ORG}', 'wacalls', '${SESSION_UPSTREAM}', 'STARTING', '\\x00'::bytea)
      on conflict (id) do update set wacalls_session_id = excluded.wacalls_session_id,
                                     wacalls_paired_at = null, status = 'STARTING';
    insert into public.contacts (id, organization_id, display_name, phone_number, is_blocked)
      values ('${CONTACT_BLOQ}', '${GOV_ORG}', 'Bloqueado da Voz', '+${PHONE_BLOQ}', true)
      on conflict (id) do update set phone_number = excluded.phone_number, is_blocked = true;
    insert into public.contacts (id, organization_id, display_name, phone_number, is_blocked)
      values ('${CONTACT_OK}', '${GOV_ORG}', 'Controle da Voz', '+${PHONE_OK}', false)
      on conflict (id) do update set phone_number = excluded.phone_number, is_blocked = false;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION_BLOQ}', '${GOV_ORG}', '${CONTACT_BLOQ}', '${SESSION}', 'ai_handling')
      on conflict (id) do update set bot_silenced_until = null, last_handoff_reason = null;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION_OK}', '${GOV_ORG}', '${CONTACT_OK}', '${SESSION}', 'ai_handling')
      on conflict (id) do update set bot_silenced_until = null, last_handoff_reason = null;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status, last_activity_at)
      values ('${DEAL_BLOQ}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${CONTACT_BLOQ}', 'Negocio do bloqueado', 'open', now() - interval '30 days')
      on conflict (id) do update set last_activity_at = now() - interval '30 days';
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status, last_activity_at)
      values ('${DEAL_OK}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${CONTACT_OK}', 'Negocio do controle', 'open', now() - interval '30 days')
      on conflict (id) do update set last_activity_at = now() - interval '30 days';
    delete from public.voice_calls where organization_id = '${GOV_ORG}' and wacalls_call_id in ('bloq-1', 'ok-1');
    delete from public.agent_inbox_items where organization_id = '${GOV_ORG}' and ref_id in ('${CONTACT_BLOQ}', '${CONTACT_OK}');
    delete from public.crm_lead_activities where organization_id = '${GOV_ORG}' and contact_id in ('${CONTACT_BLOQ}', '${CONTACT_OK}') and source_module = 'voice_calls';
  `);
  const row = await one<{ n: string }>(
    `select count(*)::text as n from public.channel_sessions where id = $1`,
    [SESSION],
  );
  if (row?.n !== "1") {
    throw new Error(`o pool não vê a sessão semeada (porta ${PORT})`);
  }
});

afterAll(async () => {
  await pool.end();
});

describe("Blocked WaCalls: line recorded, no warning, no activity", () => {
  it('control — normal contact: lost opens warning and stamps the timeline (the instrument works)', async () => {
    await callLost("ok-1", PHONE_OK);
    const row = await one<{ estado: string }>(
      `select status as estado from public.voice_calls where organization_id = $1 and wacalls_call_id = $2`,
      [GOV_ORG, "ok-1"],
    );
    expect(row?.estado).toBe("ended");
    const notice = await one<{ n: string }>(
      `select count(*)::text as n from public.agent_inbox_items
        where organization_id = $1 and kind = 'voice_call_missed' and ref_id = $2`,
      [GOV_ORG, CONTACT_OK],
    );
    expect(Number(notice?.n)).toBeGreaterThan(0);
    const activity = await one<{ n: string }>(
      `select count(*)::text as n from public.crm_lead_activities
        where organization_id = $1 and contact_id = $2 and source_module = 'voice_calls'`,
      [GOV_ORG, CONTACT_OK],
    );
    expect(Number(activity?.n)).toBeGreaterThan(0);
  });

  it('blocked: the line exists, but there is no warning or activity (refused = no interaction)', async () => {
    await callLost("bloq-1", PHONE_BLOQ);
    const row = await one<{ estado: string; contato: string | null }>(
      `select status as estado, contact_id::text as contato from public.voice_calls
        where organization_id = $1 and wacalls_call_id = $2`,
      [GOV_ORG, "bloq-1"],
    );

    expect(row?.estado).toBe("ended");
    expect(row?.contato).toBe(CONTACT_BLOQ);
    const notice = await one<{ n: string }>(
      `select count(*)::text as n from public.agent_inbox_items
        where organization_id = $1 and kind = 'voice_call_missed' and ref_id = $2`,
      [GOV_ORG, CONTACT_BLOQ],
    );
    expect(notice?.n).toBe("0");
    const activity = await one<{ n: string }>(
      `select count(*)::text as n from public.crm_lead_activities
        where organization_id = $1 and contact_id = $2 and source_module = 'voice_calls'`,
      [GOV_ORG, CONTACT_BLOQ],
    );
    expect(activity?.n).toBe("0");
  });
});
