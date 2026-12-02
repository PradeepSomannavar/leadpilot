import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  CORPO_DO_GO_LIVE,
  TITULO_DO_GO_LIVE,
  channelHealthTick,
} from "@/lib/agent-engine/health/circuit";
import { enforceHolds } from "@/lib/agent-engine/edge/crm/session-watchdog";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { warmupCapFor } from "@/lib/agent-engine/pacing/engine";
import { parseWarmupCaps } from "@/lib/agent-engine/pacing/store";
import { WARMUP_PULADO } from "@/lib/ai/pacing-knobs";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70a-2574-4000-8000-000000000001";
const ORG_B = "0be7a70a-2574-4000-8000-000000000002";
const id = (n: number): string => `0be7a70a-2574-4000-8000-${String(n).padStart(12, "0")}`;

let seq = 100;


async function number(opts: {
  org?: string;
  trava?: "go_live" | "block_rate";

  dias?: number;
  degraus?: unknown;

  mensagens?: Array<["inbound" | "outbound", string, number]>;
}): Promise<string> {
  const org = opts.org ?? ORG;
  const session = id((seq += 1));
  const contact = id((seq += 1));
  const conversation = id((seq += 1));
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
     values ($1, $2, $3, '\\x00'::bytea, 'WORKING')`,
    [session, org, `sessao-0793-${seq}`],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Lead 0793', $3)`,
    [contact, org, `+55119000${String(seq).padStart(5, "0")}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id) values ($1, $2, $3, $4)`,
    [conversation, org, contact, session],
  );
  const lock = opts.trava ?? "go_live";
  await pool.query(
    `insert into channel_session_health
       (organization_id, channel_session_id, status, health_hold_active, health_hold_reason, health_held_at, health_released_at)
     values ($1, $2, 'WORKING', true, $3, now(), case when $3 = 'go_live' then null else now() - interval '60 days' end)`,
    [org, session, lock],
  );
  await pool.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id)
     values ($1, 'other', 'info', 'item do número', 'number_health', $2)`,
    [org, session],
  );
  if (opts.dias !== undefined) {
    await pool.query(
      `insert into channel_knobs (organization_id, channel_session_id, number_activated_at, warmup_daily_caps)
       values ($1, $2, now() - make_interval(days => $3) - interval '1 hour', $4::jsonb)`,
      [org, session, opts.dias, opts.degraus === undefined ? null : JSON.stringify(opts.degraus)],
    );
  }
  for (const [direction, status, daysBehind] of opts.mensagens ?? []) {
    await pool.query(
      `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, body, sent_at)
       values ($1, $2, $3, $4, 'text', $5, $6, 'oi', now() - make_interval(days => $7))`,
      [org, conversation, session, contact, direction, status, daysBehind],
    );
  }
  return session;
}

async function state(session: string, org = ORG) {
  const { rows } = await pool.query<{
    travado: boolean;
    razao: string | null;
    liberado: boolean;
    item: string;
    auditoria: Array<{ motivo: string; itens_fechados: number }>;
  }>(
    `select h.health_hold_active as travado, h.health_hold_reason as razao,
            h.health_released_at is not null as liberado,
            (select i.status from agent_inbox_items i
              where i.organization_id = h.organization_id and i.ref_id = h.channel_session_id) as item,
            (select coalesce(jsonb_agg(a.metadata), '[]'::jsonb) from api_audit_log a
              where a.organization_id = h.organization_id and a.resource_id = h.channel_session_id
                and a.action = 'channel.go_live_liberado_na_atualizacao') as auditoria
     from channel_session_health h
     where h.organization_id = $1 and h.channel_session_id = $2`,
    [org, session],
  );
  return rows[0]!;
}

const release = async (): Promise<number> =>
  (await pool.query<{ n: number }>("select public.fn_go_live_solta_numero_formado() as n")).rows[0]!.n;


const RULE: Array<{ nome: string; degraus?: unknown; dias: number }> = [
  { nome: "padrão, 30 dias", dias: 30 },
  { nome: "padrão, 31 dias", dias: 31 },
  { nome: "pular o aquecimento, dia 0", degraus: WARMUP_PULADO, dias: 0 },
  { nome: "degraus próprios, antes do 'sem limite'", degraus: [{ minAgeDays: 0, cap: 10 }, { minAgeDays: 10, cap: null }], dias: 9 },
  { nome: "degraus próprios, no 'sem limite'", degraus: [{ minAgeDays: 0, cap: 10 }, { minAgeDays: 10, cap: null }], dias: 10 },
  { nome: "fora de ordem: vale o último alcançado", degraus: [{ minAgeDays: 10, cap: null }, { minAgeDays: 0, cap: 10 }], dias: 20 },
  { nome: "aquém do primeiro degrau: vale o primeiro", degraus: [{ minAgeDays: 5, cap: null }], dias: 2 },
  { nome: "degrau inválido cai no padrão", degraus: [{ minAgeDays: "x", cap: 1 }], dias: 40 },
  { nome: "data no futuro conta como idade 0", dias: -5 },
];

const sessions: Record<string, string> = {};

beforeAll(async () => {
  for (const org of [ORG, ORG_B]) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Org 0793 LTDA', 'Org 0793')`,
      [org, `org-0793-${org.slice(-1)}`],
    );
  }
  sessions.idade = await number({ dias: 40 });
  sessions.pulado = await number({ dias: 0, degraus: WARMUP_PULADO });
  sessions.saida = await number({ mensagens: [["outbound", "delivered", 40], ["outbound", "sent", 1]] });
  sessions.novo = await number({ dias: 3, mensagens: [["outbound", "read", 2]] });
  sessions.soEntrada = await number({ mensagens: [["inbound", "received", 40], ["outbound", "failed", 40]] });
  sessions.saude = await number({ trava: "block_rate", dias: 40 });
  sessions.vizinho = await number({ org: ORG_B });

  await pool.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id)
     values ($1, 'other', 'info', 'item de outra org', 'number_health', $2)`,
    [ORG_B, sessions.idade],
  );
  for (const caseItem of RULE) {
    sessions[caseItem.nome] = await number({ dias: caseItem.dias, degraus: caseItem.degraus });
  }
});

afterAll(async () => {
  await pool.end();
});

describe("the update transition (fn_go_live_solta_numero_formado)", () => {
  let soltos = 0;

  beforeAll(async () => {
    soltos = await release();
  });

  it("the baseline applied in install and update ran the transition ONCE", async () => {
    const { rows } = await pool.query<{ n: number }>(
      "select count(*)::int as n from api_audit_log where action = 'channel.go_live_transicao_da_atualizacao'",
    );
    expect(rows[0]!.n).toBe(1);
  });

  it("number formed by the rhythm comes out: lock released, item closed, record with the reason", async () => {
    for (const name of ["idade", "pulado"]) {
      expect(await state(sessions[name]!)).toEqual({
        travado: false,
        razao: null,
        liberado: true,
        item: "resolved",
        auditoria: [{ motivo: "ritmo_sem_limite_de_aquecimento", itens_fechados: 1 }],
      });
    }
  });

  it("number with actual output of 31 days or more comes out, even without the rhythm screen", async () => {
    expect(await state(sessions.saida!)).toMatchObject({
      liberado: true,
      item: "resolved",
      auditoria: [{ motivo: "primeira_saida_ha_31_dias_ou_mais", itens_fechados: 1 }],
    });
  });

  it("new number remains locked — and failed entry or exit do not count as age", async () => {
    for (const name of ["novo", "soEntrada"]) {
      expect(await state(sessions[name]!)).toEqual({
        travado: true,
        razao: "go_live",
        liberado: false,
        item: "open",
        auditoria: [],
      });
    }
  });

  it("health lock remains untouched, even in number formed", async () => {
    expect(await state(sessions.saude!)).toMatchObject({
      travado: true,
      razao: "block_rate",
      item: "open",
      auditoria: [],
    });
  });

  it("the neighboring org remains untouched: its number and its item that points to ours", async () => {
    expect(await state(sessions.vizinho!, ORG_B)).toMatchObject({ travado: true, liberado: false, item: "open" });
    const { rows } = await pool.query<{ status: string }>(
      "select status from agent_inbox_items where organization_id = $1 and ref_id = $2",
      [ORG_B, sessions.idade],
    );
    expect(rows.map((r) => r.status)).toEqual(["open"]);
  });

  it.each(RULE)("same engine ruler: $name", async (caseItem) => {
    const steps = parseWarmupCaps(caseItem.degraus) ?? PACING_DEFAULTS.warmupDailyCaps;
    const formed = warmupCapFor(Math.max(0, caseItem.dias), steps) === null;
    expect((await state(sessions[caseItem.nome]!)).liberado).toBe(formed);
  });

  it("returns how many you dropped, and running it again doesn't change anything", async () => {
    const formedInRule = RULE.filter(
      (c) => warmupCapFor(Math.max(0, c.dias), parseWarmupCaps(c.degraus) ?? PACING_DEFAULTS.warmupDailyCaps) === null,
    ).length;
    expect(soltos).toBe(3 + formedInRule);

    const before = await pool.query("select * from api_audit_log order by id");
    const healthBefore = await pool.query("select * from channel_session_health order by id");
    expect(await release()).toBe(0);
    expect((await pool.query("select * from api_audit_log order by id")).rows).toEqual(before.rows);
    expect((await pool.query("select * from channel_session_health order by id")).rows).toEqual(healthBefore.rows);
  });
});

describe("the new number lock item in the Central (circuit.ts)", () => {
  it("it is born as a warning and says that the returns have stopped; the old 'information' item is rewritten", async () => {

    const fresco = id((seq += 1));
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
       values ($1, $2, 'sessao-0793-fresca', '\\x00'::bytea, 'WORKING')`,
      [fresco, ORG],
    );
    await pool.query(
      `insert into channel_session_health (organization_id, channel_session_id, status) values ($1, $2, 'WORKING')`,
      [ORG, fresco],
    );

    await channelHealthTick(pool);

    const { rows } = await pool.query<{ ref_id: string; severity: string; title: string; body: string }>(
      `select ref_id, severity, title, body from agent_inbox_items
        where organization_id = $1 and ref_id = any($2::uuid[]) and status = 'open'`,
      [ORG, [fresco, sessions.novo]],
    );
    const expected = { severity: "warn", title: TITULO_DO_GO_LIVE, body: CORPO_DO_GO_LIVE };
    expect(rows.find((r) => r.ref_id === fresco)).toMatchObject(expected);
    expect(rows.find((r) => r.ref_id === sessions.novo)).toMatchObject(expected);
  });
});

describe("release returns spaced held returns (session-watchdog.ts)", () => {
  it("one every 5 minutes or so, in the same number, rather than all at the same time", async () => {
    const session = await number({});
    const { rows: conv } = await pool.query<{ contact_id: string }>(
      "select contact_id from conversations where channel_session_id = $1",
      [session],
    );
    for (let i = 0; i < 3; i += 1) {
      await pool.query(
        `insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
         values ($1, $2, 'followup_turn', jsonb_build_object('channel_session_id', $3::text), 'pending', now() - interval '1 hour')`,
        [ORG, conv[0]!.contact_id, session],
      );
    }
    expect((await enforceHolds(pool)).held).toBe(3);

    await pool.query(
      `update channel_session_health set health_hold_active = false, health_hold_reason = null
        where channel_session_id = $1`,
      [session],
    );
    expect((await enforceHolds(pool)).released).toBe(3);
    const { rows } = await pool.query<{ run_after: Date }>(
      "select run_after from job_queue where payload->>'channel_session_id' = $1 order by run_after",
      [session],
    );
    const intervalos = rows.slice(1).map((r, i) => r.run_after.getTime() - rows[i]!.run_after.getTime());
    expect(intervalos).toHaveLength(2);
    for (const ms of intervalos) expect(ms).toBeGreaterThanOrEqual(5 * 60_000);
  });
});
