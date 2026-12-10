import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { channelHealthTick } from "@/lib/agent-engine/health/circuit";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70b-2574-4000-8000-000000000001";
const id = (n: number): string => `0be7a70b-2574-4000-8000-${String(n).padStart(12, "0")}`;
let seq = 100;


async function numberWithoutRow(opts: { dias?: number; saidaHaDias?: number }): Promise<string> {
  const session = id((seq += 1));
  const contact = id((seq += 1));
  const conversation = id((seq += 1));
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
     values ($1, $2, $3, '\\x00'::bytea, 'WORKING')`,
    [session, ORG, `sessao-sem-linha-${seq}`],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Lead', $3)`,
    [contact, ORG, `+55119100${String(seq).padStart(5, "0")}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id) values ($1, $2, $3, $4)`,
    [conversation, ORG, contact, session],
  );
  if (opts.dias !== undefined) {
    await pool.query(
      `insert into channel_knobs (organization_id, channel_session_id, number_activated_at)
       values ($1, $2, now() - make_interval(days => $3) - interval '1 hour')`,
      [ORG, session, opts.dias],
    );
  }
  if (opts.saidaHaDias !== undefined) {
    await pool.query(
      `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, body, sent_at)
       values ($1, $2, $3, $4, 'text', 'outbound', 'delivered', 'oi', now() - make_interval(days => $5))`,
      [ORG, conversation, session, contact, opts.saidaHaDias],
    );
  }
  return session;
}


async function firstNoticeOfConnection(session: string): Promise<void> {
  await pool.query(
    `insert into channel_session_health (organization_id, channel_session_id, status, escalated_status)
     values ($1, $2, 'SCAN_QR_CODE', 'SCAN_QR_CODE')
     on conflict (organization_id, channel_session_id)
       do update set status = excluded.status, escalated_status = excluded.escalated_status, updated_at = now()`,
    [ORG, session],
  );
}

async function health(session: string) {
  const { rows } = await pool.query<{ travado: boolean; razao: string | null; liberado: boolean }>(
    `select health_hold_active as travado, health_hold_reason as razao, health_released_at is not null as liberado
       from channel_session_health where organization_id = $1 and channel_session_id = $2`,
    [ORG, session],
  );
  return rows[0] ?? null;
}

const sessions: Record<string, string> = {};
let soltos = 0;

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, 'org-sem-linha', 'Org LTDA', 'Org')`,
    [ORG],
  );
  sessions.peloRitmo = await numberWithoutRow({ dias: 40 });
  sessions.pelaSaida = await numberWithoutRow({ saidaHaDias: 40 });
  sessions.novo = await numberWithoutRow({ dias: 3, saidaHaDias: 2 });
  soltos = (await pool.query<{ n: number }>("select public.fn_go_live_solta_numero_formado() as n")).rows[0]!.n;
});

afterAll(async () => {
  await pool.end();
});

describe("number without health line in update", () => {
  it("the graduate gains the line already released, with the reason recorded", async () => {
    expect(soltos).toBe(2);
    expect(await health(sessions.peloRitmo!)).toEqual({ travado: false, razao: null, liberado: true });
    expect(await health(sessions.pelaSaida!)).toEqual({ travado: false, razao: null, liberado: true });
    const { rows } = await pool.query<{ resource_id: string; motivo: string }>(
      `select resource_id, metadata->>'motivo' as motivo from api_audit_log
        where action = 'channel.go_live_liberado_na_atualizacao' order by metadata->>'motivo'`,
    );
    expect(rows).toEqual([
      { resource_id: sessions.pelaSaida, motivo: "primeira_saida_ha_31_dias_ou_mais" },
      { resource_id: sessions.peloRitmo, motivo: "ritmo_sem_limite_de_aquecimento" },
    ]);
  });

  it("the new one doesn't get any lines — much less a released one", async () => {
    expect(await health(sessions.novo!)).toBeNull();
  });

  it("at the first connection notice, the former remains released and only the new one is locked", async () => {
    for (const s of Object.values(sessions)) await firstNoticeOfConnection(s);
    await channelHealthTick(pool);
    expect(await health(sessions.peloRitmo!)).toMatchObject({ travado: false, liberado: true });
    expect(await health(sessions.pelaSaida!)).toMatchObject({ travado: false, liberado: true });
    expect(await health(sessions.novo!)).toEqual({ travado: true, razao: "go_live", liberado: false });
  });

  it("spinning it again doesn't release anything anymore", async () => {
    expect((await pool.query<{ n: number }>("select public.fn_go_live_solta_numero_formado() as n")).rows[0]!.n).toBe(0);
  });
});
