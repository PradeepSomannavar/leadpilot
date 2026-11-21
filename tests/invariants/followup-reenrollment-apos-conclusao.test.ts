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
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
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
      `[followup-reenrollment] deixados para trás antes da limpeza — ` +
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
      `[followup-reenrollment] DEPOIS da limpeza — ` +
        `devidos: ${sobrou[0]!.devidos}, vivos no total: ${sobrou[0]!.totais}\n`,
    );
  }
  await pool.end();
});

beforeEach(async () => {
  await pool.query(`delete from followup_flow_pointers where name like 'Reenroll Etapa %'`);
});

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

let orgSeq = 0;
function nextOrgId(): string {
  orgSeq += 1;
  return `cccccc${String(orgSeq).padStart(2, "0")}-0000-4000-8000-000000000009`;
}

async function seedOrg(org: string): Promise<void> {
  const nome = `followup-reenroll-${org.slice(0, 8)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [org, nome, nome, nome],
  );
}

async function seedFunilComNegocio(
  org: string,
  contactId: string,
): Promise<{ etapaOrigem: string; etapaDestino: string; leadId: string }> {
  const marca = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
  const { rows: pipe } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug) values ($1, 'Funil', $2) returning id`,
    [org, `reenroll-${marca}`.slice(0, 40)],
  );
  const { rows: origem } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position) values ($1, $2, 'Contato', $3, 1000) returning id`,
    [org, pipe[0]!.id, `reo-${marca}`.slice(0, 40)],
  );
  const { rows: destino } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position) values ($1, $2, 'Proposta enviada', $3, 2000) returning id`,
    [org, pipe[0]!.id, `red-${marca}`.slice(0, 40)],
  );
  const { rows: lead } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title) values ($1, $2, $3, $4, 'Negócio') returning id`,
    [org, pipe[0]!.id, destino[0]!.id, contactId],
  );
  return { etapaOrigem: origem[0]!.id, etapaDestino: destino[0]!.id, leadId: lead[0]!.id };
}

let eventSeq = 0;
function eventoDeEtapa(org: string, leadId: string, de: string, para: string): EventRow {
  eventSeq += 1;
  return {
    id: `c0000000-0000-4000-8000-${String(eventSeq).padStart(12, "0")}`,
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

const deps = () => ({ db: gatilhoDb(), gateDb: pgGateDb(), clock: () => new Date() });

describe("re-entrada na fila depois que o follow-up terminou (comportamento congelado)", () => {
  it("contato cujo enrollment COMPLETOU é enrollado de novo no próximo movimento — hoje não há carência", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { rows: contato } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name) values ($1, 'Contato Reenroll') returning id`,
      [org],
    );
    const contactId = contato[0]!.id;
    const { etapaOrigem, etapaDestino, leadId } = await seedFunilComNegocio(org, contactId);

    const graph: FlowGraph = {
      nodes: [
        { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
        { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
      ],
      edges: [{ id: "t1-e1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
    };
    const { rows: version } = await pool.query<{ id: string }>(
      `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
      [org, JSON.stringify(graph)],
    );
    const { rows: pointer } = await pool.query<{ id: string }>(
      `insert into followup_flow_pointers (organization_id, name, status, active_version_id, trigger_config)
       values ($1, $2, 'active', $3, $4) returning id`,
      [
        org,
        `Reenroll Etapa ${Date.now()}-${Math.random()}`,
        version[0]!.id,
        JSON.stringify({ kind: "stage_change", params: { stage_id: etapaDestino } }),
      ],
    );
    const pointerId = pointer[0]!.id;
    pointersCriados.push(pointerId);

    const { rows: sess } = await pool.query<{ id: string }>(
      `insert into channel_sessions (organization_id, waha_session_name, status, webhook_secret_encrypted)
       values ($1, $2, 'WORKING', '\\x00'::bytea) returning id`,
      [org, `reenroll-${Date.now()}-${Math.random()}`],
    );
    const { rows: agent } = await pool.query<{ id: string }>(
      `insert into ai_agents (organization_id, name, system_prompt) values ($1, $2, 'prompt') returning id`,
      [org, `Agente Reenroll ${Date.now()}-${Math.random()}`],
    );
    await pool.query(
      `insert into ai_agent_versions
         (organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, followup)
       values ($1, $2, 1, 'prompt', 'anthropic', 'claude-sonnet-4-6', $3, 'published', $4)`,
      [org, agent[0]!.id, sess[0]!.id, JSON.stringify({ enabled: true, flow_pointer_ids: [pointerId] })],
    );

    // 1ª entrada na fila.
    const primeira = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(primeira.enrolled).toBe(1);

    // Enquanto VIVO, o índice org-wide barra — isto é o que garante que não há laço.
    const durante = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(durante.enrolled).toBe(0);
    expect(durante.skipped_existing).toBe(1);

    // O follow-up chega ao fim, como chegaria em produção.
    await pool.query(
      `update followup_enrollments
          set status = 'completed', outcome = 'converted', completed_at = now(), next_eval_at = null
        where organization_id = $1 and contact_id = $2`,
      [org, contactId],
    );

    const depois = await aplicaGatilhoDeEtapa(deps(), eventoDeEtapa(org, leadId, etapaOrigem, etapaDestino));
    expect(depois.enrolled).toBe(1);

    const { rows: finais } = await pool.query<{ status: string }>(
      `select status from followup_enrollments where pointer_id = $1 and contact_id = $2 order by started_at`,
      [pointerId, contactId],
    );
    expect(finais.map((r) => r.status)).toEqual(["completed", "active"]);
  });
});
