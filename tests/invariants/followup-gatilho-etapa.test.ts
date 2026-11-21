import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import type { FollowupGateDb } from "@/lib/followup/agent-followup-gate";
import { noDeGatilhoDoGrafo } from "@/lib/followup/agent-followup-gate";
import {
  EVENTO_DE_ETAPA,
  aplicaGatilhoDeEtapa,
  type GatilhoEtapaDb,
  type PointerDeEtapa,
} from "@/lib/followup/gatilho-etapa";
import type { FlowGraph } from "@/lib/followup/graph-schema";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const pointersCriados: string[] = [];

afterAll(async () => {
  if (pointersCriados.length > 0) {
    const { rows } = await pool.query<{ devidos: string; totais: string }>(
      `select
         count(*) filter (
           where status in ('active','waiting_reply')
             and next_eval_at is not null and next_eval_at <= now()
         ) as devidos,
         count(*) filter (
           where status in ('active','waiting_reply','paused_handoff','paused_manual')
         ) as totais
       from followup_enrollments where pointer_id = any($1::uuid[])`,
      [pointersCriados],
    );
    process.stdout.write(
      `[followup-gatilho-etapa] deixados para trás antes da limpeza — ` +
        `devidos: ${rows[0]!.devidos}, vivos no total: ${rows[0]!.totais}\n`,
    );
    await pool.query(`delete from followup_flow_pointers where id = any($1::uuid[])`, [pointersCriados]);

    const { rows: sobrou } = await pool.query<{ devidos: string; totais: string }>(
      `select
         count(*) filter (
           where status in ('active','waiting_reply')
             and next_eval_at is not null and next_eval_at <= now()
         ) as devidos,
         count(*) filter (
           where status in ('active','waiting_reply','paused_handoff','paused_manual')
         ) as totais
       from followup_enrollments where pointer_id = any($1::uuid[])`,
      [pointersCriados],
    );
    process.stdout.write(
      `[followup-gatilho-etapa] DEPOIS da limpeza — ` +
        `devidos: ${sobrou[0]!.devidos}, vivos no total: ${sobrou[0]!.totais}\n`,
    );
  }
  await pool.end();
});

beforeEach(async () => {
  await pool.query(
    `delete from followup_flow_pointers where trigger_config->>'kind' = 'stage_change'
       or name like 'Gatilho Etapa %'`,
  );
});

// ---- GatilhoEtapaDb sobre pg puro (prod usa createSupabaseGatilhoEtapaDb) ----

function gatilhoDb(): GatilhoEtapaDb {
  return {
    async carregaPointersDeEtapa(orgId) {
      const { rows } = await pool.query<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: unknown;
      }>(
        `select id, organization_id, active_version_id, trigger_config
           from followup_flow_pointers
          where organization_id = $1 and status = 'active' and active_version_id is not null`,
        [orgId],
      );
      const pointers: PointerDeEtapa[] = [];
      for (const row of rows) {
        if (!row.active_version_id) continue;
        // O MESMO parse do adapter de produção e do publish: é ele que separa
        // um pointer de etapa de um de silêncio.
        const parsed = triggerConfigSchema.safeParse(row.trigger_config);
        if (!parsed.success || parsed.data.kind !== "stage_change") continue;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
          stage_id: parsed.data.params.stage_id,
        });
      }
      return pointers;
    },
    async carregaContatoDoNegocio(orgId, leadId) {
      const { rows } = await pool.query<{ contact_id: string | null }>(
        `select contact_id from crm_leads where id = $1 and organization_id = $2`,
        [leadId, orgId],
      );
      return rows[0]?.contact_id ?? null;
    },
    async carregaNoDeGatilho(orgId, versionId) {
      const { rows } = await pool.query<{ graph: FlowGraph }>(
        `select graph from followup_flow_versions where organization_id = $1 and id = $2`,
        [orgId, versionId],
      );
      if (rows.length === 0) return null;
      return noDeGatilhoDoGrafo(rows[0]!.graph);
    },
    async insereEnrollment(input) {
      try {
        const { rows } = await pool.query<{ id: string }>(
          input.next_eval_at === undefined || input.next_eval_at === null
            ? `insert into followup_enrollments
                 (organization_id, pointer_id, version_id, contact_id, current_node_id, status, agent_id)
               values ($1, $2, $3, $4, $5, 'active', $6) returning id`
            : `insert into followup_enrollments
                 (organization_id, pointer_id, version_id, contact_id, current_node_id, status, agent_id, next_eval_at)
               values ($1, $2, $3, $4, $5, 'active', $6, $7) returning id`,
          [
            input.organization_id,
            input.pointer_id,
            input.version_id,
            input.contact_id,
            input.current_node_id,
            input.agent_id,
            ...(input.next_eval_at === undefined || input.next_eval_at === null ? [] : [input.next_eval_at]),
          ],
        );
        return { inserted: true, id: rows[0]!.id };
      } catch (err) {
        if ((err as { code?: string }).code === "23505") return { inserted: false, id: null };
        throw err;
      }
    },
    async insereEventoDoEnrollment(evento) {
      try {
        await pool.query(
          `insert into followup_enrollment_events
             (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            evento.organization_id,
            evento.enrollment_id,
            evento.node_id,
            evento.event_type,
            JSON.stringify(evento.payload),
            evento.idempotency_key,
          ],
        );
      } catch (err) {
        if ((err as { code?: string }).code !== "23505") throw err;
      }
    },
  };
}

/** Espelha `createSupabaseFollowupGateDb` contra `ai_agent_versions` real. */
function pgGateDb(): FollowupGateDb {
  return {
    async loadEnabledPublishedFollowupAgents(orgId) {
      const { rows } = await pool.query<{ agent_id: string; followup: unknown }>(
        `select agent_id, followup from ai_agent_versions where organization_id = $1 and status = 'published'`,
        [orgId],
      );
      const byAgent = new Map<string, Set<string>>();
      for (const row of rows) {
        const f = row.followup as { enabled?: unknown; flow_pointer_ids?: unknown } | null;
        if (!f || f.enabled !== true || !Array.isArray(f.flow_pointer_ids)) continue;
        const set = byAgent.get(row.agent_id) ?? new Set<string>();
        for (const id of f.flow_pointer_ids) if (typeof id === "string") set.add(id);
        if (set.size > 0) byAgent.set(row.agent_id, set);
      }
      return [...byAgent].map(([agentId, ids]) => ({ agentId, pointerIds: [...ids] }));
    },
  };
}

// ---- seeds ----

let orgSeq = 0;
function nextOrgId(): string {
  orgSeq += 1;
  return `eeeeee${String(orgSeq).padStart(2, "0")}-0000-4000-8000-000000000001`;
}

async function seedOrg(org: string): Promise<void> {
  const name = `followup-gatilho-etapa-${org.slice(0, 8)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [org, name, name, name],
  );
}

async function seedContact(org: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name) values ($1, 'Contato do Gatilho') returning id`,
    [org],
  );
  return rows[0]!.id;
}

/** Funil com DUAS etapas e um negócio na primeira — o desenho mínimo do "entrou na etapa X". */
async function seedFunilComNegocio(
  org: string,
  contactId: string | null,
): Promise<{ etapaOrigem: string; etapaDestino: string; leadId: string }> {
  const marca = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
  const { rows: pipe } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug) values ($1, 'Funil', $2) returning id`,
    [org, `funil-${marca}`.slice(0, 40)],
  );
  const pipelineId = pipe[0]!.id;
  const { rows: origem } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position) values ($1, $2, 'Contato', $3, 1000) returning id`,
    [org, pipelineId, `contato-${marca}`.slice(0, 40)],
  );
  const { rows: destino } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position) values ($1, $2, 'Proposta enviada', $3, 2000) returning id`,
    [org, pipelineId, `proposta-${marca}`.slice(0, 40)],
  );
  const { rows: lead } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title) values ($1, $2, $3, $4, 'Negócio') returning id`,
    [org, pipelineId, destino[0]!.id, contactId],
  );
  return { etapaOrigem: origem[0]!.id, etapaDestino: destino[0]!.id, leadId: lead[0]!.id };
}

async function seedFluxo(
  org: string,
  trigger: Record<string, unknown>,
  opts?: { comIa?: boolean },
): Promise<{ pointerId: string; versionId: string }> {
  const graph = {
    nodes: [
      { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
      ...(opts?.comIa
        ? [{ id: "c1", type: "ai_classify" as const, label: "Class", position: { x: 0, y: 0 }, config: {} }]
        : []),
      { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
    ],
    edges: [{ id: "t1-e1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
  } as FlowGraph;
  const { rows: version } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(graph)],
  );
  const { rows: pointer } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id, trigger_config)
     values ($1, $2, 'active', $3, $4) returning id`,
    [org, `Gatilho Etapa ${Date.now()}-${Math.random()}`, version[0]!.id, JSON.stringify(trigger)],
  );
  // Registrado para o `afterAll` apagar exatamente o que este arquivo criou —
  // é o cascade deste pointer que leva embora os enrollments devidos.
  pointersCriados.push(pointer[0]!.id);
  return { pointerId: pointer[0]!.id, versionId: version[0]!.id };
}

async function seedAgentePublicado(
  org: string,
  opts: { status?: string; enabled?: boolean; pointerIds?: string[] },
): Promise<string> {
  const { rows: sess } = await pool.query<{ id: string }>(
    `insert into channel_sessions (organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'WORKING', '\\x00'::bytea) returning id`,
    [org, `gatilho-etapa-${Date.now()}-${Math.random()}`],
  );
  const { rows: agent } = await pool.query<{ id: string }>(
    `insert into ai_agents (organization_id, name, system_prompt) values ($1, $2, 'prompt') returning id`,
    [org, `Agente do Gatilho ${Date.now()}-${Math.random()}`],
  );
  const followup = { enabled: opts.enabled ?? true, flow_pointer_ids: opts.pointerIds ?? [] };
  await pool.query(
    `insert into ai_agent_versions
       (organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, followup)
     values ($1, $2, 1, 'prompt', 'anthropic', 'claude-sonnet-4-6', $3, $4, $5)`,
    [org, agent[0]!.id, sess[0]!.id, opts.status ?? "published", JSON.stringify(followup)],
  );
  return agent[0]!.id;
}

let eventSeq = 0;
function eventoDeEtapa(org: string, leadId: string, de: string | null, para: string): EventRow {
  eventSeq += 1;
  return {
    id: `f0000000-0000-4000-8000-${String(eventSeq).padStart(12, "0")}`,
    organization_id: org,
    event_type: EVENTO_DE_ETAPA,
    entity_kind: "crm_lead",
    entity_id: leadId,
    payload: { from_stage_id: de, to_stage_id: para },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

const CLOCK = () => new Date();
const deps = () => ({ db: gatilhoDb(), gateDb: pgGateDb(), clock: CLOCK });

// ---- 1. enrolla + não duplica -------------------------------------------

describe("gatilho de etapa — enrolla o negócio que entrou na etapa armada", () => {
  it("fluxo armado na etapa + agente publicado → 1 enrollment no nó trigger; reprocessar o evento não duplica", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    const { pointerId } = await seedFluxo(org, { kind: "stage_change", params: { stage_id: etapaDestino } });
    const agentId = await seedAgentePublicado(org, { pointerIds: [pointerId] });

    const row = eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino);
    const s1 = await aplicaGatilhoDeEtapa(deps(), row);
    expect(s1.matched).toBe(true);
    expect(s1.pointers_armados).toBe(1);
    expect(s1.enrolled).toBe(1);

    const { rows } = await pool.query<{ current_node_id: string; status: string; agent_id: string | null }>(
      `select current_node_id, status, agent_id from followup_enrollments where pointer_id = $1 and contact_id = $2`,
      [pointerId, contactId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.current_node_id).toBe("t1");
    expect(rows[0]!.status).toBe("active");
    expect(rows[0]!.agent_id).toBe(agentId);

    // O índice org-wide é quem barra a 2ª vez — não uma condição no TS.
    const s2 = await aplicaGatilhoDeEtapa(deps(), row);
    expect(s2.enrolled).toBe(0);
    expect(s2.skipped_existing).toBe(1);
    const { rows: depois } = await pool.query<{ n: string }>(
      `select count(*) as n from followup_enrollments where pointer_id = $1 and contact_id = $2`,
      [pointerId, contactId],
    );
    expect(Number(depois[0]!.n)).toBe(1);
  });

  it("grava a proveniência na timeline do enrollment (de que negócio e de qual etapa para qual)", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    const { pointerId } = await seedFluxo(org, { kind: "stage_change", params: { stage_id: etapaDestino } });
    await seedAgentePublicado(org, { pointerIds: [pointerId] });

    await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));

    const { rows } = await pool.query<{ event_type: string; payload: Record<string, unknown> }>(
      `select e.event_type, e.payload
         from followup_enrollment_events e
         join followup_enrollments en on en.id = e.enrollment_id
        where en.pointer_id = $1 and en.contact_id = $2`,
      [pointerId, contactId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.event_type).toBe("enrolled_by_stage_change");
    expect(rows[0]!.payload.lead_id).toBe(leadId);
    expect(rows[0]!.payload.from_stage_id).toBe(etapaOrigem);
    expect(rows[0]!.payload.to_stage_id).toBe(etapaDestino);
  });
});

// ---- 2. gate real contra ai_agent_versions -------------------------------

describe("gatilho de etapa — o gate do agente, contra ai_agent_versions real", () => {
  it("versão em RASCUNHO, grafo de IA, não libera o fluxo", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    const { pointerId } = await seedFluxo(
      org,
      { kind: "stage_change", params: { stage_id: etapaDestino } },
      { comIa: true },
    );
    await seedAgentePublicado(org, { status: "draft", pointerIds: [pointerId] });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("agente publicado com follow-up DESLIGADO, grafo de IA, não libera o fluxo", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    const { pointerId } = await seedFluxo(
      org,
      { kind: "stage_change", params: { stage_id: etapaDestino } },
      { comIa: true },
    );
    await seedAgentePublicado(org, { enabled: false, pointerIds: [pointerId] });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("sem agente, grafo só de texto enrolla com agent_id nulo", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    await seedFluxo(org, { kind: "stage_change", params: { stage_id: etapaDestino } });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.enrolled).toBe(1);
    expect(s.pointers_barrados_pelo_gate).toBe(0);
  });
});

// ---- 3. o que não é este gatilho ----------------------------------------

describe("gatilho de etapa — não dispara no que não é dele", () => {
  it("fluxo armado em OUTRA etapa do mesmo funil não dispara", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    const { pointerId } = await seedFluxo(org, { kind: "stage_change", params: { stage_id: etapaOrigem } });
    await seedAgentePublicado(org, { pointerIds: [pointerId] });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.pointers_armados).toBe(0);
    expect(s.enrolled).toBe(0);
  });

  it("fluxo de SILÊNCIO ativo na mesma org não é confundido com um de etapa", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);
    const { pointerId } = await seedFluxo(org, {
      kind: "silence",
      params: { threshold_minutes: 30 },
    });
    await seedAgentePublicado(org, { pointerIds: [pointerId] });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.pointers_armados).toBe(0);
    expect(s.enrolled).toBe(0);
  });

  it("negócio SEM contato não enrolla — e o desfecho é contado, não engolido", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, null);
    const { pointerId } = await seedFluxo(org, { kind: "stage_change", params: { stage_id: etapaDestino } });
    await seedAgentePublicado(org, { pointerIds: [pointerId] });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.sem_contato).toBe(1);
    expect(s.enrolled).toBe(0);
  });
});

// ---- 4. um follow-up vivo por lead, ORG-WIDE -----------------------------

describe("gatilho de etapa — respeita 'um follow-up vivo por lead' entre fluxos diferentes", () => {
  it("contato já vivo em OUTRO fluxo da org não é enrollado de novo", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);

    // Fluxo A: manual, com o contato JÁ vivo nele.
    const { pointerId: manualId, versionId: manualVersion } = await seedFluxo(org, { kind: "manual" });
    await pool.query(
      `insert into followup_enrollments
         (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
       values ($1, $2, $3, $4, 't1', 'active', now())`,
      [org, manualId, manualVersion, contactId],
    );

    // Fluxo B: o de etapa, devidamente armado e liberado.
    const { pointerId } = await seedFluxo(org, { kind: "stage_change", params: { stage_id: etapaDestino } });
    await seedAgentePublicado(org, { pointerIds: [pointerId] });

    const s = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(s.pointers_armados).toBe(1);
    expect(s.enrolled).toBe(0);
    expect(s.skipped_existing).toBe(1);
  });
});
