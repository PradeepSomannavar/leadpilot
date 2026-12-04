import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { despacharEventoWacalls } from "@/lib/wacalls/events-bridge";
import type { WacallsSessionMap } from "@/lib/wacalls/events-bridge";

import { GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const SESSION = "dddddddd-2222-4000-8000-000000000011";
const SESSION_UPSTREAM = "wacalls-sessao-recusa-pessoal";
const CONTACT_PERSONAL = "dddddddd-3333-4000-8000-000000000011";
const DEAL_PERSONAL = "dddddddd-6666-4000-8000-000000000011";
const PHONE_PERSONAL = "5511977770011";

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
    insert into public.contacts (id, organization_id, display_name, phone_number, is_blocked, is_personal)
      values ('${CONTACT_PERSONAL}', '${GOV_ORG}', 'Pessoal da Voz', '+${PHONE_PERSONAL}', false, true)
      on conflict (id) do update set phone_number = excluded.phone_number, is_blocked = false, is_personal = true;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status, last_activity_at)
      values ('${DEAL_PERSONAL}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${CONTACT_PERSONAL}', 'Negocio do pessoal', 'open', now() - interval '30 days')
      on conflict (id) do update set last_activity_at = now() - interval '30 days';
    delete from public.voice_calls where organization_id = '${GOV_ORG}' and wacalls_call_id = 'pessoal-1';
    delete from public.agent_inbox_items where organization_id = '${GOV_ORG}' and ref_id = '${CONTACT_PERSONAL}';
    delete from public.crm_lead_activities where organization_id = '${GOV_ORG}' and contact_id = '${CONTACT_PERSONAL}' and source_module = 'voice_calls';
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

describe("Personal contact WaCalls: recorded line, no warning, no activity", () => {
  it("the lost one exists, with the contact resolved, but there is no warning or activity", async () => {
    await callLost("pessoal-1", PHONE_PERSONAL);
    const row = await one<{ estado: string; contato: string | null }>(
      `select status as estado, contact_id::text as contato from public.voice_calls
        where organization_id = $1 and wacalls_call_id = $2`,
      [GOV_ORG, "pessoal-1"],
    );
    expect(row?.estado).toBe("ended");
    expect(row?.contato).toBe(CONTACT_PERSONAL);
    const notice = await one<{ n: string }>(
      `select count(*)::text as n from public.agent_inbox_items
        where organization_id = $1 and kind = 'voice_call_missed' and ref_id = $2`,
      [GOV_ORG, CONTACT_PERSONAL],
    );
    expect(notice?.n).toBe("0");
    const activity = await one<{ n: string }>(
      `select count(*)::text as n from public.crm_lead_activities
        where organization_id = $1 and contact_id = $2 and source_module = 'voice_calls'`,
      [GOV_ORG, CONTACT_PERSONAL],
    );
    expect(activity?.n).toBe("0");
  });
});
