import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { despacharEventoWacalls } from "@/lib/wacalls/events-bridge";
import type { WacallsSessionMap } from "@/lib/wacalls/events-bridge";

import { GOV_AGENT_A, GOV_ORG, seedGov, sql } from "./gov-helpers";

const VOICE_SESSION = "cccccccc-2222-4000-8000-0000000000e1";
const SESSION_UPSTREAM = "wacalls-sessao-do-inferido";
const PEER = "5511955550000@s.whatsapp.net";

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
  return despacharEventoWacalls(pool, new Map<string, WacallsSessionMap>(), JSON.stringify(ev), logMudo);
}

async function sense(id: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ direction: string }>(
    `select direction from public.voice_calls where organization_id = $1 and wacalls_call_id = $2`,
    [GOV_ORG, id],
  );
  return rows[0]?.direction;
}

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.channel_sessions
      (id, organization_id, provider, wacalls_session_id, status, webhook_secret_encrypted)
      values ('${VOICE_SESSION}', '${GOV_ORG}', 'wacalls', '${SESSION_UPSTREAM}', 'WORKING', '\\x00'::bytea)
      on conflict (id) do update set wacalls_session_id = excluded.wacalls_session_id;
  `);
  const { rows } = await pool.query(`select 1 from public.channel_sessions where id = $1`, [VOICE_SESSION]);
  if (rows.length !== 1) throw new Error(`o pool não vê a sessão de voz semeada (porta ${PORT})`);
});

afterAll(async () => {
  await pool.end();
});

describe("the inferred meaning is only valid in INSERT", () => {
  it("received serviced by CRM continues to be received when the next event arrives with owner", async () => {
    const ID = "inferido-recebida-atendida";
    await dispatch({ type: "call-status", sessionId: SESSION_UPSTREAM, id: ID, status: "ringing", peer: PEER, startedAt: Date.now(), owner: null });
    expect(await sense(ID)).toBe("inbound");

    await dispatch({ type: "call-status", sessionId: SESSION_UPSTREAM, id: ID, status: "connected", peer: PEER, startedAt: Date.now(), owner: GOV_AGENT_A });
    expect(await sense(ID), "o dono do atendimento virou a recebida em feita").toBe("inbound");
  });

  it("control: the feat remains done when a next event arrives without an owner", async () => {
    const ID = "inferido-feita-sem-dono-depois";
    await dispatch({ type: "call-status", sessionId: SESSION_UPSTREAM, id: ID, status: "ringing", peer: PEER, startedAt: Date.now(), owner: GOV_AGENT_A });
    expect(await sense(ID)).toBe("outbound");
    await dispatch({ type: "call-status", sessionId: SESSION_UPSTREAM, id: ID, status: "connected", peer: PEER, startedAt: Date.now() });
    expect(await sense(ID)).toBe("outbound");
  });
});
