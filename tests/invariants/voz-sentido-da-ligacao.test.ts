import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { despacharEventoWacalls } from "@/lib/wacalls/events-bridge";
import type { WacallsSessionMap } from "@/lib/wacalls/events-bridge";

import { GOV_AGENT_A, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const VOICE_SESSION = "cccccccc-2222-4000-8000-0000000000d1";
const VOICE_CONTACT = "cccccccc-3333-4000-8000-0000000000d1";
const VOICE_DEAL = "cccccccc-6666-4000-8000-0000000000d1";
const SESSION_UPSTREAM = "wacalls-sessao-do-sentido";


const PHONE = "5511966660000";
const PHONE_E_164 = `+${PHONE}`;
const PEER = `${PHONE}@s.whatsapp.net`;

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

async function sense(id: string) {
  return one<{ direction: string; status: string; contato: string | null; atendida: string | null }>(
    `select direction, status, contact_id as contato, answered_at::text as atendida
       from public.voice_calls where organization_id = $1 and wacalls_call_id = $2`,
    [GOV_ORG, id],
  );
}

async function notices(): Promise<number> {
  const r = await one<{ n: string }>(
    `select count(*)::text as n from public.agent_inbox_items
      where organization_id = $1 and kind = 'voice_call_missed' and title like '%' || $2 || '%'`,
    [GOV_ORG, PHONE],
  );
  return Number(r?.n ?? 0);
}

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.channel_sessions
      (id, organization_id, provider, wacalls_session_id, status, webhook_secret_encrypted)
      values ('${VOICE_SESSION}', '${GOV_ORG}', 'wacalls', '${SESSION_UPSTREAM}', 'WORKING', '\\x00'::bytea)
      on conflict (id) do update set wacalls_session_id = excluded.wacalls_session_id;
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${VOICE_CONTACT}', '${GOV_ORG}', 'Contato do Sentido', '${PHONE_E_164}')
      on conflict (id) do update set phone_number = excluded.phone_number;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status)
      values ('${VOICE_DEAL}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${VOICE_CONTACT}', 'Negocio do sentido', 'open')
      on conflict (id) do nothing;
    delete from public.voice_calls where organization_id = '${GOV_ORG}' and peer_phone = '${PHONE}';
    delete from public.agent_inbox_items
      where organization_id = '${GOV_ORG}' and kind = 'voice_call_missed' and title like '%${PHONE}%';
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

describe("the sense of connection when the event does not bring it", () => {
  const DONE = "sentido-feita";
  const RECEIVED = "sentido-recebida";
  const NASCIDA_OF_INCOMING = "sentido-incoming";
  const OF_SNAPSHOT = "sentido-snapshot";
  const FIXED = "sentido-corrigida";

  it("with an owner and no direction, the call is OUTGOING; without an answer, it remains in the timeline as 'sem resposta' and does NOT open 'perdida'", async () => {
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: DONE,
      status: "ringing",
      peer: PEER,
      startedAt: Date.now(),
      owner: GOV_AGENT_A,
    });
    expect((await sense(DONE))?.direction).toBe("outbound");

    const before = await notices();
    await dispatch({
      type: "call-ended",
      sessionId: SESSION_UPSTREAM,
      id: DONE,
      reason: "timeout",
      endedAt: Date.now(),
      owner: GOV_AGENT_A,
    });


    expect(await notices()).toBe(before);
    const activity = await one<{ tipo: string }>(
      `select type as tipo from public.crm_lead_activities
        where organization_id = $1 and source_module = 'voice_calls'
          and source_id = (select id from public.voice_calls
                            where organization_id = $1 and wacalls_call_id = $2)`,
      [GOV_ORG, DONE],
    );


    expect(activity?.tipo).toBe("voice_call_unanswered");
  });

  it("without an owner, the call is INCOMING; `incoming` confirms without duplicating, and an unanswered call still opens the notification", async () => {
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: RECEIVED,
      status: "ringing",
      peer: PEER,
      startedAt: Date.now(),
      owner: null,
    });
    expect((await sense(RECEIVED))?.direction).toBe("inbound");
    await dispatch({
      type: "incoming",
      sessionId: SESSION_UPSTREAM,
      id: RECEIVED,
      peer: PEER,
      offeredAt: Date.now(),
    });
    const rowsLocal = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls
        where organization_id = $1 and wacalls_call_id = $2`,
      [GOV_ORG, RECEIVED],
    );
    expect(rowsLocal?.n).toBe("1");

    const before = await notices();
    await dispatch({
      type: "call-ended",
      sessionId: SESSION_UPSTREAM,
      id: RECEIVED,
      reason: "timeout",
      endedAt: Date.now(),
    });
    expect(await notices()).toBe(before + 1);
  });

  it("`incoming` without previous call-status creates the line as received, ringing, with the contact resolved", async () => {
    await dispatch({
      type: "incoming",
      sessionId: SESSION_UPSTREAM,
      id: NASCIDA_OF_INCOMING,
      peer: PEER,
      offeredAt: Date.now(),
    });
    const row = await sense(NASCIDA_OF_INCOMING);
    expect(row).toMatchObject({ direction: "inbound", status: "ringing", contato: VOICE_CONTACT });
  });

  it("the reconnection call-list snapshot records the true meaning, even without an owner", async () => {


    await dispatch({
      type: "call-list",
      calls: [
        {
          sessionId: SESSION_UPSTREAM,
          callId: OF_SNAPSHOT,
          direction: "outbound",
          peer: PEER,
          startedAt: Date.now(),
          status: "connected",
          owner: null,
        },
      ],
    });
    const row = await sense(OF_SNAPSHOT);
    expect(row?.direction).toBe("outbound");
    expect(row?.status).toBe("connected");
    expect(row?.atendida).not.toBeNull();
  });

  it("defense: `incoming` corrects to received a line whose inference was in error", async () => {
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: FIXED,
      status: "connected",
      peer: PEER,
      startedAt: Date.now(),
      owner: GOV_AGENT_A,
    });
    expect((await sense(FIXED))?.direction).toBe("outbound");
    await dispatch({
      type: "incoming",
      sessionId: SESSION_UPSTREAM,
      id: FIXED,
      peer: PEER,
      offeredAt: Date.now(),
    });
    expect((await sense(FIXED))?.direction).toBe("inbound");
  });
  it("the snapshot DECLARES the meaning and corrects the line that the inference had already recorded", async () => {
    const ID = "sentido-snapshot-corrige";
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: ID,
      status: "ringing",
      peer: PEER,
      startedAt: Date.now(),
      owner: null,
    });
    expect((await sense(ID))?.direction).toBe("inbound");
    await dispatch({
      type: "call-list",
      calls: [{ sessionId: SESSION_UPSTREAM, callId: ID, direction: "outbound", peer: PEER, startedAt: Date.now(), status: "ringing", owner: null }],
    });
    expect((await sense(ID))?.direction).toBe("outbound");
  });

  it("the snapshot does not abort on the first bad record: the following ones enter", async () => {
    const GOOD = "sentido-snapshot-depois-do-ruim";
    await dispatch({
      type: "call-list",
      calls: [
        { sessionId: SESSION_UPSTREAM, id: "chave-errada", status: "ringing", peer: PEER },
        { sessionId: SESSION_UPSTREAM, callId: "sentido-status-invalido", direction: "outbound", peer: PEER, startedAt: Date.now(), status: "status-que-o-check-recusa", owner: null },
        { sessionId: SESSION_UPSTREAM, callId: GOOD, direction: "outbound", peer: PEER, startedAt: Date.now(), status: "ringing", owner: null },
      ],
    });
    expect((await sense(GOOD))?.direction).toBe("outbound");
  });

  it("`incoming` without id or without peer does not create ghost line", async () => {
    const before = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls where organization_id = $1`,
      [GOV_ORG],
    );
    await dispatch({ type: "incoming", sessionId: SESSION_UPSTREAM, peer: PEER, offeredAt: Date.now() });
    await dispatch({ type: "incoming", sessionId: SESSION_UPSTREAM, id: "sem-peer", offeredAt: Date.now() });
    const after = await one<{ n: string }>(
      `select count(*)::text as n from public.voice_calls where organization_id = $1`,
      [GOV_ORG],
    );
    expect(after?.n).toBe(before?.n);
    expect(await sense("undefined")).toBeUndefined();
  });
});

describe("the contact of the call by the two spellings of the ninth digit", () => {
  it("peer WITHOUT the ninth finds the contact registered WITH the ninth", async () => {
    const WITHOUT_NONO = PHONE.slice(0, 4) + PHONE.slice(5);
    const ID = "grafia-sem-nono";
    await dispatch({
      type: "call-status",
      sessionId: SESSION_UPSTREAM,
      id: ID,
      status: "ringing",
      peer: `${WITHOUT_NONO}@s.whatsapp.net`,
      startedAt: Date.now(),
      owner: GOV_AGENT_A,
    });
    expect((await sense(ID))?.contato).toBe(VOICE_CONTACT);

    const INCOMING = "grafia-sem-nono-incoming";
    await dispatch({
      type: "incoming",
      sessionId: SESSION_UPSTREAM,
      id: INCOMING,
      peer: `${WITHOUT_NONO}@s.whatsapp.net`,
      offeredAt: Date.now(),
    });
    expect((await sense(INCOMING))?.contato).toBe(VOICE_CONTACT);
  });
});

describe("the device unlinked by the cell phone returns to 'unpaired'", () => {
  async function pairing() {
    return one<{ pareada: boolean; status: string }>(
      `select wacalls_paired_at is not null as pareada, status from public.channel_sessions where id = $1`,
      [VOICE_SESSION],
    );
  }

  it("logged_out clears the pairing; the QR of an ongoing pairing does not", async () => {
    await pool.query(
      `update public.channel_sessions set wacalls_paired_at = now(), status = 'WORKING' where id = $1`,
      [VOICE_SESSION],
    );


    await dispatch({ type: "auth-state", sessionId: SESSION_UPSTREAM, paired: false, state: "qr", qr: "x" });
    expect(await pairing()).toEqual({ pareada: true, status: "WORKING" });



    await dispatch({ type: "auth-state", sessionId: SESSION_UPSTREAM, paired: false, state: "logged_out" });
    expect(await pairing()).toEqual({ pareada: false, status: "STOPPED" });


    await dispatch({ type: "auth-state", sessionId: SESSION_UPSTREAM, paired: true, state: "open" });
    expect(await pairing()).toEqual({ pareada: true, status: "WORKING" });
  });
});
