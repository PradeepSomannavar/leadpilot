import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createOperatorTurnHandler } from "@/lib/agent-engine/agent/operator-turn";
import type { InboundTurnDeps } from "@/lib/agent-engine/agent/inbound-turn";
import type { JobRow } from "@/lib/agent-engine/queue/queue";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70b-0000-4000-8000-000000000001";
const CONTACT = "0be7a70b-0000-4000-8000-000000000002";
const SESSION = "0be7a70b-0000-4000-8000-000000000003";
const CONV = "0be7a70b-0000-4000-8000-000000000004";
const AGENT = "0be7a70b-0000-4000-8000-000000000005";
const VERSION = "0be7a70b-0000-4000-8000-000000000006";
const PIPELINE = "0be7a70b-0000-4000-8000-000000000007";
const STAGE = "0be7a70b-0000-4000-8000-000000000008";
const LEAD = "0be7a70b-0000-4000-8000-000000000009";
const CONV_B = "0be7a70b-0000-4000-8000-00000000000a";
const SESSION_B = "0be7a70b-0000-4000-8000-00000000000b";
/** O job do turno do Conversador — o MESMO valor que `job().payload.origin_job_id`. */
const ORIGIN_JOB = "0be7a70b-0000-4000-8000-0000000000bb";

/** A declaração que o Conversador deixou: uma promessa, com prazo. */
const DECLARACAO = {
  intencoes: [{ o_que: "quer remarcar a consulta", evidencia: "pode ser na terça?" }],
  promessas: [{ o_que: "vou confirmar o horário e te retorno", prazo: "2026-08-11" }],
  nada_a_declarar: false,
};

function fakeLogger(): Logger & { entries: Array<{ level: string; msg: string; fields?: Record<string, unknown> }> } {
  const entries: Array<{ level: string; msg: string; fields?: Record<string, unknown> }> = [];
  return {
    entries,
    info: (msg, fields) => entries.push({ level: "info", msg, ...(fields !== undefined ? { fields } : {}) }),
    warn: (msg, fields) => entries.push({ level: "warn", msg, ...(fields !== undefined ? { fields } : {}) }),
    error: (msg, fields) => entries.push({ level: "error", msg, ...(fields !== undefined ? { fields } : {}) }),
  };
}

function fakeDeps(log: Logger): InboundTurnDeps {
  return {
    crmCfg: { supabase: createClient("http://127.0.0.1", "test-key") },
    llmCfg: {},
    knobs: {
      historyLimit: 20,
      maxContextTokens: 1_000,
      notesIndexMaxTokens: 500,
      maxSteps: 6,
      queuedRetryDelayMs: 1_000,
      breaker: {
        exactFailureWarn: 2,
        exactFailureBlock: 4,
        sameToolFailureWarn: 3,
        sameToolFailureHalt: 6,
        noProgressWarn: 2,
        noProgressBlock: 4,
      },
    },
    log,
  };
}

function job(): JobRow {
  return {
    id: "0be7a70b-0000-4000-8000-0000000000aa",
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "operator_turn",
    source_event_id: null,
    payload: {
      conversation_id: CONV,
      origin_job_id: ORIGIN_JOB,
      agent_id: AGENT,
    },
    status: "running",
    priority: 100,
    run_after: new Date(),
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    locked_by: "test-worker",
    locked_at: new Date(),
    created_at: new Date(),
  };
}

async function avisosAbertos(): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from agent_inbox_items
      where organization_id = $1 and kind = 'promise_unfulfilled'`,
    [ORG],
  );
  return Number(rows[0]?.n ?? "0");
}

async function rodarOperador(conversa = CONV): Promise<ReturnType<typeof fakeLogger>> {
  const log = fakeLogger();
  const j = job();
  j.payload = { ...(j.payload as Record<string, unknown>), conversation_id: conversa };
  await createOperatorTurnHandler(fakeDeps(log))(j, pool, { workerId: "test-worker" });
  return log;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-operador-handoff', 'Org Handoff LTDA', 'Org Handoff')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'operador-handoff-session', 'WORKING', '\\x00'::bytea)
     on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead do Handoff', '+5511900000912') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
    [CONV, ORG, CONTACT, SESSION],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, 'Agente do handoff', 'system') on conflict (id) do nothing`,
    [AGENT, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model,
        channel_session_id, status, operator_enabled)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published', true)
     on conflict (id) do nothing`,
    [VERSION, ORG, AGENT, SESSION],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [VERSION, AGENT]);
  await pool.query(
    `insert into job_queue (id, organization_id, contact_id, kind, payload)
     values ($1, $2, $3, 'inbound_turn', '{}') on conflict (id) do nothing`,
    [ORIGIN_JOB, ORG, CONTACT],
  );
  await pool.query(
    `insert into lead_checkpoints (organization_id, contact_id, job_id, rolling_summary, declaracao)
     values ($1, $2, $3, 'quer remarcar', $4::jsonb)`,
    [ORG, CONTACT, ORIGIN_JOB, JSON.stringify(DECLARACAO)],
  );

  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug)
     values ($1, $2, 'Funil do handoff', 'funil-do-handoff') on conflict (id) do nothing`,
    [PIPELINE, ORG],
  );
  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
     values ($1, $2, $3, 'Novo', 'novo', 1) on conflict (id) do nothing`,
    [STAGE, ORG, PIPELINE],
  );
  await pool.query(
    `insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status)
     values ($1, $2, $3, $4, $5, 'Negócio do handoff', 'open') on conflict (id) do nothing`,
    [LEAD, ORG, PIPELINE, STAGE, CONTACT],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'operador-handoff-session-b', 'WORKING', '\\x00'::bytea)
     on conflict (id) do nothing`,
    [SESSION_B, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
    [CONV_B, ORG, CONTACT, SESSION_B],
  );

  // Controle positivo do pool: no banco errado as contagens viriam zeradas e
  // pareceriam medição.
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from lead_checkpoints where organization_id = $1 and declaracao is not null`,
    [ORG],
  );
  if (rows[0]?.n !== "1") throw new Error(`fixture não chegou ao banco da porta ${PORT}`);
});

beforeEach(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
  await pool.query(`delete from event_log where organization_id = $1`, [ORG]);
  await pool.query(`delete from crm_lead_activities where organization_id = $1`, [ORG]);
  await pool.query(`update contacts set force_human = false where id = $1`, [CONTACT]);
  await pool.query(`update conversations set bot_silenced_until = null where id = $1`, [CONV]);
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("o Operador respeita o humano que assumiu", () => {
  it("GUARDA DE VACUIDADE — sem handoff, este mesmo cenário escreve na Central", async () => {
    // Sem este caso, os dois abaixo passariam por a fixture não fazer nada.
    const log = await rodarOperador();
    expect(await avisosAbertos(), "a fixture não chegou a produzir o aviso — os casos de handoff abaixo não medem nada").toBe(1);
    expect(log.entries.some((e) => e.msg.includes("operador rodou"))).toBe(true);
  });

  it("com force_human no contato, não escreve nada e diz por quê", async () => {
    await pool.query(`update contacts set force_human = true where id = $1`, [CONTACT]);

    const log = await rodarOperador();

    expect(await avisosAbertos(), "o Operador escreveu na Central depois de um humano assumir").toBe(0);
    const pulou = log.entries.find((e) => e.fields?.porque === "handoff_humano");
    expect(pulou, "pulou sem registrar o motivo — return mudo").toBeTruthy();
    expect(pulou?.fields?.desfecho).toBe("pulado");
    // Não basta não agir: o caminho não pode nem ter chegado a rodar o papel.
    expect(log.entries.some((e) => e.msg.includes("operador rodou"))).toBe(false);
  });

  it("com a conversa silenciada (bot_silenced_until no futuro), também não escreve", async () => {
    // O outro braço do `or` de isLeadInHandoff. Cobrir só o force_human deixaria
    // passar um conserto que checasse uma fonte e esquecesse a outra.
    await pool.query(
      `update conversations set bot_silenced_until = now() + interval '1 hour' where id = $1`,
      [CONV],
    );

    const log = await rodarOperador();

    expect(await avisosAbertos()).toBe(0);
    expect(log.entries.some((e) => e.fields?.porque === "handoff_humano")).toBe(true);
  });

  it("silêncio VENCIDO não é handoff — o papel volta a operar sozinho", async () => {
    await pool.query(
      `update conversations set bot_silenced_until = now() - interval '1 hour' where id = $1`,
      [CONV],
    );

    await rodarOperador();

    expect(await avisosAbertos(), "handoff vencido continuou barrando o papel").toBe(1);
  });

});

describe("o desfecho do Operador vira registro", () => {
  async function eventosDoOperador(): Promise<Array<Record<string, unknown>>> {
    const { rows } = await pool.query<{ payload: Record<string, unknown> }>(
      `select payload from event_log
        where organization_id = $1 and event_type = 'agent.operator_turn'
        order by created_at`,
      [ORG],
    );
    return rows.map((r) => r.payload);
  }

  it("toda execução deixa uma linha em event_log — inclusive a que não age", async () => {
    await pool.query(`update contacts set force_human = true where id = $1`, [CONTACT]);
    await rodarOperador();
    const eventos = await eventosDoOperador();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.desfecho).toBe("pulado");
    expect(eventos[0]!.porque).toBe("handoff_humano");
  });

  it("a promessa sem responsável aparece na TIMELINE do negócio, não só no banco", async () => {
    await rodarOperador();
    const { rows } = await pool.query<{ type: string; payload: Record<string, unknown> }>(
      `select a.type, a.payload from crm_lead_activities a
        where a.organization_id = $1 and a.type = 'promise_unowned'`,
      [ORG],
    );
    expect(rows, "a linha não chegou à timeline — o dono do negócio não vê").toHaveLength(1);
    expect(rows[0]!.payload.porque).toBe("operador_sem_ferramentas");
  });

  it("o MESMO problema aberto não abre um segundo aviso", async () => {
    // Dedup por (kind, ref). N cópias do mesmo item enterram o item que pedia
    // decisão — alarme repetido treina o dono a ignorar o alarme certo.
    await rodarOperador();
    await rodarOperador();
    expect(await avisosAbertos()).toBe(1);
  });

  it("mas OUTRA conversa abre o seu — a chave não é cega", async () => {
    await rodarOperador(CONV);
    await rodarOperador(CONV_B);
    expect(await avisosAbertos()).toBe(2);
  });

  it("o aviso NÃO afirma cumprimento — nem no título, nem no corpo", async () => {
    // A regra de escrita, cobrada onde o texto de fato chega ao banco: o teste de
    // unidade guarda a função, este guarda a linha que a Central vai ler.
    await rodarOperador();
    const { rows } = await pool.query<{ title: string; body: string }>(
      `select title, body from agent_inbox_items
        where organization_id = $1 and kind = 'promise_unfulfilled'`,
      [ORG],
    );
    expect(rows).toHaveLength(1);
    const texto = `${rows[0]!.title} ${rows[0]!.body}`.toLowerCase();
    for (const proibido of ["cumpriu", "cumprida", "cumprimento"]) {
      expect(texto, `o aviso voltou a afirmar cumprimento ("${proibido}")`).not.toContain(proibido);
    }
    expect(texto).toContain("responsável");
  });

  it("com um humano na conversa, registra o desfecho e NÃO abre aviso", async () => {
    // A exceção declarada: a Central é para o que ninguém está olhando. Quem
    // acabou de assumir está com a conversa aberta na frente.
    await pool.query(`update contacts set force_human = true where id = $1`, [CONTACT]);
    await rodarOperador();
    expect(await avisosAbertos()).toBe(0);
    expect(await eventosDoOperador()).toHaveLength(1);
  });
});
