import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { despacharEventoWacalls } from "@/lib/wacalls/events-bridge";
import type { WacallsSessionMap } from "@/lib/wacalls/events-bridge";

import {
  GOV_AGENT_A,
  GOV_ORG,
  GOV_PIPELINE,
  GOV_SESSION,
  GOV_STAGE,
  seedGov,
  sql,
} from "./gov-helpers";


const VOICE_SESSION = "cccccccc-2222-4000-8000-0000000000v1".replace("v", "a");
const VOICE_CONTACT = "cccccccc-3333-4000-8000-0000000000f1";
const VOICE_CONVERSATION = "cccccccc-4444-4000-8000-0000000000f1";
const VOICE_DEAL = "cccccccc-6666-4000-8000-0000000000f1";
const SESSION_UPSTREAM = "wacalls-sessao-de-teste";
const PHONE = "5511977770000";
const PHONE_E_164 = `+${PHONE}`;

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

const CALL = "chamada-de-teste-1";

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.channel_sessions
      (id, organization_id, provider, wacalls_session_id, status, webhook_secret_encrypted)
      values ('${VOICE_SESSION}', '${GOV_ORG}', 'wacalls', '${SESSION_UPSTREAM}', 'STARTING', '\\x00'::bytea)
      on conflict (id) do update set wacalls_session_id = excluded.wacalls_session_id,
                                     wacalls_paired_at = null, status = 'STARTING';
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${VOICE_CONTACT}', '${GOV_ORG}', 'Contato da Voz', '${PHONE_E_164}')
      on conflict (id) do update set phone_number = excluded.phone_number;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${VOICE_CONVERSATION}', '${GOV_ORG}', '${VOICE_CONTACT}', '${GOV_SESSION}', 'ai_handling')
      on conflict (id) do update set bot_silenced_until = null, last_handoff_reason = null;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status, last_activity_at)
      values ('${VOICE_DEAL}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${VOICE_CONTACT}', 'Negocio da voz', 'open', now() - interval '30 days')
      on conflict (id) do update set last_activity_at = now() - interval '30 days';
    delete from public.voice_calls where organization_id = '${GOV_ORG}';
    delete from public.agent_inbox_items where organization_id = '${GOV_ORG}' and kind = 'voice_call_missed';
    delete from public.event_log where organization_id = '${GOV_ORG}' and event_type = 'voice_call.ended';
    delete from public.crm_lead_activities where organization_id = '${GOV_ORG}' and source_module = 'voice_calls';
  `);

  const row = await one<{ n: string }>(
    `select count(*)::text as n from public.channel_sessions where id = $1`,
    [VOICE_SESSION],
  );
  if (row?.n !== "1") {
    throw new Error(`o pool não vê a sessão de voz semeada (porta ${PORT})`);
  }
});

afterAll(async () => {
  await pool.end();
});

describe("pairing — heartbeat does not rewrite the session every minute", () => {
  it("the first auth-state pairs; the following do not touch the line", async () => {
    await dispatch({ type: "auth-state", sessionId: SESSION_UPSTREAM, paired: true, state: "open" });
    const after = await one<{ pareada: string; status: string; atualizada: string }>(
      `select wacalls_paired_at::text as pareada, status, updated_at::text as atualizada
         from public.channel_sessions where id = $1`,
      [VOICE_SESSION],
    );
    expect(after?.pareada).not.toBeNull();
    expect(after?.status).toBe("WORKING");



    await dispatch({ type: "auth-state", sessionId: SESSION_UPSTREAM, paired: true, state: "open" });
    const denovo = await one<{ pareada: string; atualizada: string }>(
      `select wacalls_paired_at::text as pareada, updated_at::text as atualizada
         from public.channel_sessions where id = $1`,
      [VOICE_SESSION],
    );
    expect(denovo?.pareada).toBe(after?.pareada);
    expect(denovo?.atualizada).toBe(after?.atualizada);
  });

  it("session that fell and came back is rescheduled as WORKING", async () => {


    await pool.query(`update public.channel_sessions set status = 'STOPPED' where id = $1`, [
      VOICE_SESSION,
    ]);
    await dispatch({ type: "auth-state", sessionId: SESSION_UPSTREAM, paired: true, state: "open" });
    const row = await one<{ status: string }>(
      `select status from public.channel_sessions where id = $1`,
      [VOICE_SESSION],
    );
    expect(row?.status).toBe("WORKING");
  });
});

describe("the AI is silent while the call is on", () => {
  it("connected mutes the contact's conversation; ended returns the voice", async () => {
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: CALL,
      status: "ringing",
      peer: `${PHONE}@s.whatsapp.net`,
      direction: "inbound",
      startedAt: Date.now(),
    });

    let conv = await one<{ ate: string | null }>(
      `select bot_silenced_until::text as ate from public.conversations where id = $1`,
      [VOICE_CONVERSATION],
    );
    expect(conv?.ate).toBeNull();

    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: CALL,
      status: "connected",
      peer: `${PHONE}@s.whatsapp.net`,
      direction: "inbound",
      startedAt: Date.now(),
      owner: GOV_AGENT_A,
    });
    conv = await one<{ ate: string | null }>(
      `select bot_silenced_until::text as ate from public.conversations where id = $1`,
      [VOICE_CONVERSATION],
    );
    expect(conv?.ate).not.toBeNull();
    const current = await one<{ calada: boolean }>(
      `select (bot_silenced_until > now()) as calada from public.conversations where id = $1`,
      [VOICE_CONVERSATION],
    );
    expect(current?.calada).toBe(true);



    const ceiling = await one<{ finito: boolean }>(
      `select (bot_silenced_until < 'infinity'::timestamptz) as finito
         from public.conversations where id = $1`,
      [VOICE_CONVERSATION],
    );
    expect(ceiling?.finito).toBe(true);

    await dispatch({
      type: "call-ended",
      sessionId: SESSION_UPSTREAM,
      id: CALL,
      reason: "user_ended",
      endedAt: Date.now(),
      owner: GOV_AGENT_A,
    });
    conv = await one<{ ate: string | null }>(
      `select bot_silenced_until::text as ate from public.conversations where id = $1`,
      [VOICE_CONVERSATION],
    );
    expect(conv?.ate).toBeNull();
  });

  it("turning off DOES NOT erase the silence that another owner has set", async () => {
    await pool.query(
      `update public.conversations
          set bot_silenced_until = 'infinity', last_handoff_reason = 'Atendente assumiu'
        where id = $1`,
      [VOICE_CONVERSATION],
    );
    await pool.query(`delete from public.voice_calls where organization_id = $1`, [GOV_ORG]);
    const other = "chamada-de-teste-2";
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: other,
      status: "connected",
      peer: `${PHONE}@s.whatsapp.net`,
      direction: "inbound",
      startedAt: Date.now(),
      owner: GOV_AGENT_A,
    });
    await dispatch({
      type: "call-ended",
      sessionId: SESSION_UPSTREAM,
      id: other,
      reason: "user_ended",
      endedAt: Date.now(),
    });
    const conv = await one<{ motivo: string | null; duravel: boolean | null }>(
      `select last_handoff_reason as motivo,
              (bot_silenced_until = 'infinity'::timestamptz) as duravel
         from public.conversations where id = $1`,
      [VOICE_CONVERSATION],
    );
    expect(conv?.motivo).toBe("Atendente assumiu");
    expect(conv?.duravel).toBe(true);

    await pool.query(
      `update public.conversations set bot_silenced_until = null, last_handoff_reason = null where id = $1`,
      [VOICE_CONVERSATION],
    );
  });
});

describe("Missed call becomes a warning with a door, and the reason becomes a phrase from people", () => {
  const LOST = "chamada-de-teste-3";

  beforeAll(async () => {
    await pool.query(
      `update public.crm_leads set last_activity_at = now() - interval '30 days' where id = $1`,
      [VOICE_DEAL],
    );
  });

  it("the warning points to the contact and does not load upstream token", async () => {
    await pool.query(`delete from public.voice_calls where organization_id = $1`, [GOV_ORG]);
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: LOST,
      status: "ringing",
      peer: `${PHONE}@s.whatsapp.net`,
      direction: "inbound",
      startedAt: Date.now(),
    });
    await dispatch({
      type: "call-ended",
      sessionId: SESSION_UPSTREAM,
      id: LOST,
      reason: "do_not_disturb",
      endedAt: Date.now(),
    });

    const notice = await one<{
      kind: string;
      title: string;
      body: string;
      ref_kind: string | null;
      ref_id: string | null;
    }>(
      `select kind, title, body, ref_kind, ref_id from public.agent_inbox_items
        where organization_id = $1 and kind = 'voice_call_missed'
        order by created_at desc limit 1`,
      [GOV_ORG],
    );
    expect(notice).toBeDefined();


    expect(notice?.ref_kind).toBe("contact");
    expect(notice?.ref_id).toBe(VOICE_CONTACT);
    expect(notice?.title).toContain(PHONE);
    expect(notice?.body).not.toContain("do_not_disturb");
    expect(notice?.body).toMatch(/não perturbe/i);
  });

  it("Missed call DOES NOT break business silence", async () => {
    const lead = await one<{ velho: boolean }>(
      `select (last_activity_at < now() - interval '20 days') as velho
         from public.crm_leads where id = $1`,
      [VOICE_DEAL],
    );
    expect(lead?.velho).toBe(true);
    const activity = await one<{ tipo: string; ator: string }>(
      `select type as tipo, actor_kind as ator from public.crm_lead_activities
        where organization_id = $1 and source_module = 'voice_calls'
        order by created_at desc limit 1`,
      [GOV_ORG],
    );
    expect(activity?.tipo).toBe("voice_call_missed");
  });
});

describe("call answered: owner, silence broken, event consumed", () => {
  const SERVED = "chamada-de-teste-4";

  it("Whoever answered signs the timeline and the deal stops being cold", async () => {
    await pool.query(`delete from public.voice_calls where organization_id = $1`, [GOV_ORG]);
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: SERVED,
      status: "connected",
      peer: `${PHONE}@s.whatsapp.net`,
      direction: "inbound",
      startedAt: Date.now() - 60_000,
      owner: GOV_AGENT_A,
    });
    await dispatch({
      type: "call-ended",
      sessionId: SESSION_UPSTREAM,
      id: SERVED,
      reason: "user_ended",
      endedAt: Date.now(),
      owner: GOV_AGENT_A,
    });

    const call = await one<{ dono: string | null; atendida: string | null }>(
      `select owner_user_id as dono, answered_at::text as atendida
         from public.voice_calls where organization_id = $1 and wacalls_call_id = $2`,
      [GOV_ORG, SERVED],
    );
    expect(call?.dono).toBe(GOV_AGENT_A);
    expect(call?.atendida).not.toBeNull();

    const activity = await one<{ tipo: string; ator: string; quem: string | null }>(
      `select type as tipo, actor_kind as ator, performed_by_user_id as quem
         from public.crm_lead_activities
        where organization_id = $1 and source_module = 'voice_calls'
        order by created_at desc limit 1`,
      [GOV_ORG],
    );
    expect(activity?.tipo).toBe("voice_call");


    expect(activity?.ator).toBe("user");
    expect(activity?.quem).toBe(GOV_AGENT_A);



    const lead = await one<{ quente: boolean }>(
      `select (last_activity_at > now() - interval '1 minute') as quente
         from public.crm_leads where id = $1`,
      [VOICE_DEAL],
    );
    expect(lead?.quente).toBe(true);
  });

  it("the registration event is born 'done', not hanging in the queue forever", async () => {
    const ev = await one<{ status: string }>(
      `select status from public.event_log
        where organization_id = $1 and event_type = 'voice_call.ended'
        order by created_at desc limit 1`,
      [GOV_ORG],
    );
    expect(ev?.status).toBe("done");
  });

  it("work on the phone appears in the agent's metrics", async () => {
    const metrics = await one<{ atendidas: number }>(
      `select coalesce((
         select (a ->> 'calls_answered')::int
           from jsonb_array_elements(
                  public.fn_attendant_metrics($1, now() - interval '1 day', now() + interval '1 day', $2)
                  -> 'attendants') as a
          where a ->> 'user_id' = $2::text
       ), 0) as atendidas`,
      [GOV_ORG, GOV_AGENT_A],
    );
    expect(metrics?.atendidas).toBeGreaterThanOrEqual(1);
  });
});

describe("LGPD: the caller's phone number does not survive anonymization", () => {
  it("cascade reaches voice_calls", async () => {
    const before = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls
        where organization_id = $1 and contact_id = $2 and peer_phone = $3`,
      [GOV_ORG, VOICE_CONTACT, PHONE],
    );
    expect(Number(before?.n)).toBeGreaterThan(0);

    await pool.query(`select public.fn_lgpd_cascade_redact_contact($1, $2, gen_random_uuid())`, [
      GOV_ORG,
      VOICE_CONTACT,
    ]);

    const left = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls
        where organization_id = $1 and peer_phone = $2`,
      [GOV_ORG, PHONE],
    );

    expect(left?.n).toBe("0");



    const restou = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls where organization_id = $1`,
      [GOV_ORG],
    );
    expect(Number(restou?.n)).toBeGreaterThan(0);
    const owner = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls
        where organization_id = $1 and owner_user_id is not null`,
      [GOV_ORG],
    );
    expect(owner?.n).toBe("0");
  });
});

describe("Deleting the channel does not delete the call history", () => {
  it("FK refuses deletion instead of cascading the history although", async () => {
    await expect(
      pool.query(`delete from public.channel_sessions where id = $1`, [VOICE_SESSION]),
    ).rejects.toThrow(/violates foreign key constraint|voice_calls/i);
    const left = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls where channel_session_id = $1`,
      [VOICE_SESSION],
    );
    expect(Number(left?.n)).toBeGreaterThan(0);
  });
});
