import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import {
  runSilenceSweep,
  type SilenceSweepDb,
  type SilencePointer,
} from "@/lib/followup/silence-sweep";
import { isPointerEnabledForAutomaticTrigger, noDeGatilhoDoGrafo, type FollowupGateDb } from "@/lib/followup/agent-followup-gate";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";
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

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query(`delete from followup_flow_pointers where trigger_config->>'kind' = 'silence'`);
});



function silenceSweepDb(): SilenceSweepDb {
  return {
    async loadActiveSilencePointers(): Promise<SilencePointer[]> {
      const { rows } = await pool.query<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: {
          kind: string;
          params?: {
            threshold_minutes: number;
            segments?: string[];
            reentry_pause_minutes?: number;
            max_silence_minutes?: number;
            reentry_pause_basis?: "ultima_mensagem" | "ultimo_envio";
          };
        };
        handoff_policy: "pause" | "cancel" | "allow";
      }>(
        `select id, organization_id, active_version_id, trigger_config, handoff_policy
         from followup_flow_pointers
         where status = 'active' and active_version_id is not null`,
      );
      const pointers: SilencePointer[] = [];
      for (const row of rows) {
        if (row.trigger_config.kind !== "silence" || !row.active_version_id) continue;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
          threshold_minutes: row.trigger_config.params!.threshold_minutes,
          segments: row.trigger_config.params!.segments ?? [],
          reentry_pause_minutes: row.trigger_config.params!.reentry_pause_minutes ?? 0,
          ...(row.trigger_config.params!.max_silence_minutes
            ? { max_silence_minutes: row.trigger_config.params!.max_silence_minutes }
            : {}),
          ...(row.trigger_config.params!.reentry_pause_basis
            ? { reentry_pause_basis: row.trigger_config.params!.reentry_pause_basis }
            : {}),
          handoff_policy: row.handoff_policy,
        });
      }
      return pointers;
    },
    async loadSilentContactIds(orgId, cutoffIso, segments, sinceIso) {
      const { rows } = await pool.query<{ contact_id: string; last_inbound_at: string; tags: string[]; is_blocked: boolean }>(
        `select conv.contact_id, max(conv.last_inbound_at) as last_inbound_at,
                c.tags as tags, c.is_blocked as is_blocked
         from conversations conv
         join contacts c on c.id = conv.contact_id
         where conv.organization_id = $1 and conv.last_inbound_at is not null
           and conv.status <> all($2::text[])
         group by conv.contact_id, c.tags, c.is_blocked`,
        [orgId, CONVERSATION_TERMINAL_STATUSES],
      );
      const cutoff = new Date(cutoffIso).getTime();
      const since = sinceIso ? new Date(sinceIso).getTime() : null;
      return rows
        .filter((r) => !r.is_blocked)
        .filter((r) => new Date(r.last_inbound_at).getTime() <= cutoff)
        .filter((r) => since === null || new Date(r.last_inbound_at).getTime() >= since)
        .filter((r) => segments.length === 0 || segments.some((s) => r.tags.includes(s)))
        .map((r) => r.contact_id);
    },


    async loadContatosComRetornoVivo(orgId) {
      const { rows } = await pool.query<{ contact_id: string }>(
        `select contact_id from cron_jobs
          where organization_id = $1 and kind = 'at' and job_kind = 'followup_turn'
            and enabled and cancelled_at is null and contact_id is not null
            and payload->>'followup_enrollment_id' is null`,
        [orgId],
      );
      return new Set(rows.map((r) => r.contact_id));
    },
    async loadEncerramentosDoFluxo(orgId, pointerId, contactIds) {
      const { rows } = await pool.query<{ contact_id: string; fim: Date; ultima: Date | null }>(
        `select e.contact_id,
                max(greatest(coalesce(e.completed_at, e.updated_at), e.updated_at)) as fim,
                (select max(conv.last_inbound_at) from conversations conv
                  where conv.organization_id = $1 and conv.contact_id = e.contact_id) as ultima
           from followup_enrollments e
          where e.organization_id = $1 and e.pointer_id = $2
            and e.status in ('completed', 'cancelled', 'dead')
            and e.contact_id = any($3::uuid[])
          group by e.contact_id`,
        [orgId, pointerId, contactIds],
      );
      return new Map(
        rows.map((r) => [r.contact_id, { encerradaEm: r.fim.getTime(), ultimaMensagemEm: r.ultima?.getTime() ?? null }]),
      );
    },

    async loadContatosComPessoaNoComando(orgId, contactIds) {
      const { rows } = await pool.query<{ contact_id: string }>(
        `select contact_id from (
           select distinct on (conv.contact_id) conv.contact_id,
                  (conv.assignee_kind = 'user' or c.force_human
                   or coalesce(conv.bot_silenced_until > now(), false)) as com_pessoa
             from conversations conv
             join contacts c on c.id = conv.contact_id
            where conv.organization_id = $1 and conv.contact_id = any($2::uuid[])
            order by conv.contact_id, conv.last_inbound_at desc nulls last
         ) x where com_pessoa`,
        [orgId, contactIds],
      );
      return new Set(rows.map((r) => r.contact_id));
    },

    async loadContatosComInscricaoViva(orgId, contactIds) {
      const { rows } = await pool.query<{ contact_id: string }>(
        `select distinct contact_id from followup_enrollments
          where organization_id = $1 and contact_id = any($2::uuid[])
            and status in ('active','waiting_reply','paused_handoff','paused_manual')`,
        [orgId, contactIds],
      );
      return new Set(rows.map((r) => r.contact_id));
    },
    async loadTriggerNode(orgId, versionId) {
      const { rows } = await pool.query<{ graph: FlowGraph }>(
        `select graph from followup_flow_versions where organization_id = $1 and id = $2`,
        [orgId, versionId],
      );
      if (rows.length === 0) return null;
      return noDeGatilhoDoGrafo(rows[0]!.graph);
    },
    async loadContactIdsEmCooldown(orgId, pointerId, contactIds, cutoffIso) {
      if (contactIds.length === 0) return new Set();
      const { rows } = await pool.query<{ contact_id: string }>(
        `select distinct contact_id from followup_enrollments
         where organization_id = $1 and pointer_id = $2 and contact_id = any($3::uuid[])
           and status not in ('active','waiting_reply','paused_handoff','paused_manual')
           and updated_at >= $4`,
        [orgId, pointerId, contactIds, cutoffIso],
      );
      return new Set(rows.map((r) => r.contact_id));
    },
    async insertEnrollment(input) {
      try {
        await pool.query(
          `insert into followup_enrollments
             (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, agent_id)
           values ($1, $2, $3, $4, $5, 'active', $6, $7)`,
          [
            input.organization_id,
            input.pointer_id,
            input.version_id,
            input.contact_id,
            input.current_node_id,
            input.next_eval_at,
            input.agent_id,
          ],
        );
        return { inserted: true };
      } catch (err) {
        if ((err as { code?: string }).code === "23505") return { inserted: false };
        throw err;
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
  return `dddddd${String(orgSeq).padStart(2, "0")}-0000-4000-8000-000000000001`;
}

async function seedOrg(org: string): Promise<void> {
  const name = `followup-silence-${org.slice(0, 8)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [org, name, name, name],
  );
}

async function seedContact(
  org: string,
  opts?: { tags?: string[]; isBlocked?: boolean; forceHuman?: boolean },
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, tags, is_blocked, force_human)
     values ($1, 'Silence Contact', $2, $3, $4) returning id`,
    [org, opts?.tags ?? [], opts?.isBlocked ?? false, opts?.forceHuman ?? false],
  );
  return rows[0]!.id;
}

async function seedChannelSession(org: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into channel_sessions (organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'WORKING', '\\x00'::bytea) returning id`,
    [org, `silence-session-${Date.now()}-${Math.random()}`],
  );
  return rows[0]!.id;
}


async function seedConversation(org: string, contactId: string, agoMinutes: number | null): Promise<string> {
  const sessionId = await seedChannelSession(org);
  const lastInboundExpr = agoMinutes === null ? "null" : `now() - interval '${agoMinutes} minutes'`;
  const { rows } = await pool.query<{ id: string }>(
    `insert into conversations (organization_id, contact_id, channel_session_id, status, is_group, last_inbound_at)
     values ($1, $2, $3, 'open', false, ${lastInboundExpr}) returning id`,
    [org, contactId, sessionId],
  );
  return rows[0]!.id;
}



async function seedConversationWithStatus(
  org: string,
  contactId: string,
  agoMinutes: number,
  status: string,
): Promise<string> {
  const sessionId = await seedChannelSession(org);
  const { rows } = await pool.query<{ id: string }>(
    `insert into conversations (organization_id, contact_id, channel_session_id, status, is_group, last_inbound_at)
     values ($1, $2, $3, $4, false, now() - interval '${agoMinutes} minutes') returning id`,
    [org, contactId, sessionId, status],
  );
  return rows[0]!.id;
}

async function seedConversationAt(org: string, contactId: string, atIso: string): Promise<string> {
  const sessionId = await seedChannelSession(org);
  const { rows } = await pool.query<{ id: string }>(
    `insert into conversations (organization_id, contact_id, channel_session_id, status, is_group, last_inbound_at)
     values ($1, $2, $3, 'open', false, $4) returning id`,
    [org, contactId, sessionId, atIso],
  );
  return rows[0]!.id;
}

async function seedSilenceFlow(
  org: string,
  opts?: {
    thresholdMinutes?: number;
    segments?: string[];
    comIa?: boolean;
    reentryPauseMinutes?: number;
    handoffPolicy?: "pause" | "cancel" | "allow";
    maxSilenceMinutes?: number;
    reentryPauseBasis?: "ultima_mensagem" | "ultimo_envio";
  },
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
  const { rows: versionRows } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(graph)],
  );
  const versionId = versionRows[0]!.id;
  const triggerConfig = {
    kind: "silence",
    params: {
      threshold_minutes: opts?.thresholdMinutes ?? 60,
      segments: opts?.segments ?? [],
      ...(opts?.reentryPauseMinutes !== undefined ? { reentry_pause_minutes: opts.reentryPauseMinutes } : {}),
      ...(opts?.maxSilenceMinutes !== undefined ? { max_silence_minutes: opts.maxSilenceMinutes } : {}),
      ...(opts?.reentryPauseBasis !== undefined ? { reentry_pause_basis: opts.reentryPauseBasis } : {}),
    },
  };
  const { rows: pointerRows } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id, trigger_config, handoff_policy)
     values ($1, $2, 'active', $3, $4, $5) returning id`,
    [
      org,
      `Silence Flow ${Date.now()}-${Math.random()}`,
      versionId,
      JSON.stringify(triggerConfig),
      opts?.handoffPolicy ?? "pause",
    ],
  );
  return { pointerId: pointerRows[0]!.id, versionId };
}

async function seedPublishedAgentVersion(
  org: string,
  opts: { status?: string; enabled?: boolean; pointerIds?: string[]; agentId?: string },
): Promise<string> {
  const sessionId = await seedChannelSession(org);
  const { rows: agentRows } = await pool.query<{ id: string }>(
    opts.agentId
      ? `insert into ai_agents (id, organization_id, name, system_prompt) values ($3, $1, $2, 'prompt') returning id`
      : `insert into ai_agents (organization_id, name, system_prompt) values ($1, $2, 'prompt') returning id`,
    opts.agentId
      ? [org, `Silence Gate Agent ${Date.now()}-${Math.random()}`, opts.agentId]
      : [org, `Silence Gate Agent ${Date.now()}-${Math.random()}`],
  );
  const agentId = agentRows[0]!.id;
  const followup = { enabled: opts.enabled ?? true, flow_pointer_ids: opts.pointerIds ?? [] };
  await pool.query(
    `insert into ai_agent_versions
       (organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, followup)
     values ($1, $2, 1, 'prompt', 'anthropic', 'claude-sonnet-4-6', $3, $4, $5)`,
    [org, agentId, sessionId, opts.status ?? "published", JSON.stringify(followup)],
  );
  return agentId;
}

async function countEnrollments(pointerId: string, contactId: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*) as n from followup_enrollments where pointer_id = $1 and contact_id = $2`,
    [pointerId, contactId],
  );
  return Number(rows[0]!.n);
}

const CLOCK = () => new Date();



describe("runSilenceSweep — wraps gated silent contact without duplicating", () => {
  it("pointer silence enabled + silence contact > threshold → 1 enrollment; 2nd scan does not duplicate", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const deps = { db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK };

    const summary1 = await runSilenceSweep(deps);
    expect(summary1.pointers_scanned).toBeGreaterThanOrEqual(1);
    expect(summary1.enrolled).toBe(1);
    expect(summary1.skipped_existing).toBe(0);

    const enrollment = await pool.query<{ current_node_id: string; status: string }>(
      `select current_node_id, status from followup_enrollments where pointer_id = $1 and contact_id = $2`,
      [pointerId, contactId],
    );
    expect(enrollment.rows).toHaveLength(1);
    expect(enrollment.rows[0]!.current_node_id).toBe("t1");
    expect(enrollment.rows[0]!.status).toBe("active");


    const summary2 = await runSilenceSweep(deps);
    expect(summary2.enrolled).toBe(0);
    expect(summary2.skipped_existing).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);

    expect(versionId).toBeTruthy();
  });
});



describe("runSilenceSweep — post-completion cooldown (does not re-enroll at every cron tick)", () => {
  it("enrollment of this pointer ENDED less than threshold_minutes ago → DO NOT reinscribe (contact remains silent)", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const thresholdMinutes = 120;
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes });
    const agentId = await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 200);

    await pool.query(
      `insert into followup_enrollments
         (organization_id, pointer_id, version_id, contact_id, current_node_id, status,
          next_eval_at, agent_id, started_at, completed_at, updated_at, outcome)
       values ($1,$2,$3,$4,'e1','completed', null, $5,
               now() - interval '3 minutes', now() - interval '1 minute', now() - interval '1 minute',
               'exhausted')`,
      [org, pointerId, versionId, contactId, agentId],
    );

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(0);
    expect(summary.skipped_cooldown).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("same scenario, but the last attempt ENDED more than threshold_minutes ago → re-enroll normally", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const thresholdMinutes = 30;
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes });
    const agentId = await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    await pool.query(
      `insert into followup_enrollments
         (organization_id, pointer_id, version_id, contact_id, current_node_id, status,
          next_eval_at, agent_id, started_at, completed_at, updated_at, outcome)
       values ($1,$2,$3,$4,'e1','completed', null, $5,
               now() - interval '40 minutes', now() - interval '38 minutes', now() - interval '38 minutes',
               'exhausted')`,
      [org, pointerId, versionId, contactId, agentId],
    );

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_cooldown).toBe(0);
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(2);
  });

  it("SLOW flow (started_at outside the window, but ENDED now) → still on cooldown at the end, not at the start", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const thresholdMinutes = 120;
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes });
    const agentId = await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 200);

    await pool.query(
      `insert into followup_enrollments
         (organization_id, pointer_id, version_id, contact_id, current_node_id, status,
          next_eval_at, agent_id, started_at, completed_at, updated_at, outcome)
       values ($1,$2,$3,$4,'e1','completed', null, $5,
               now() - interval '5 days', now() - interval '1 minute', now() - interval '1 minute',
               'exhausted')`,
      [org, pointerId, versionId, contactId, agentId],
    );

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(0);
    expect(summary.skipped_cooldown).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("STILL ALIVE (active status) does not count as enrollment cooldown — continues to be skipped_existing by the unique index", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const agentId = await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    await pool.query(
      `insert into followup_enrollments
         (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, agent_id)
       values ($1,$2,$3,$4,'e1','active', now(), $5)`,
      [org, pointerId, versionId, contactId, agentId],
    );

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_cooldown).toBe(0);
    expect(summary.skipped_existing).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });
});



describe("runSilenceSweep — agent gate", () => {
  it("silent contact, NO agent, text-only graph → enrolls with null agent_id", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.pointers_gated_out).toBe(0);
    expect(summary.enrolled).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
    const { rows } = await pool.query<{ agent_id: string | null }>(
      `select agent_id from followup_enrollments where pointer_id = $1 and contact_id = $2`,
      [pointerId, contactId],
    );
    expect(rows[0]!.agent_id).toBeNull();
  });

  it("silent contact, NO agent, graph that requires AI → 0 enrollments", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 30, comIa: true });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.pointers_gated_out).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });

  it("agent exists but with followup.enabled=false, AI graph → gate-out too", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 30, comIa: true });
    await seedPublishedAgentVersion(org, { enabled: false, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.pointers_gated_out).toBeGreaterThanOrEqual(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });
});



describe("runSilenceSweep — boundary de threshold", () => {
  it("silent contact for LESS than threshold_minutes → does not enroll", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 10);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.pointers_gated_out).toBe(0);
    expect(summary.enrolled).toBe(0);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });

  it("silence EXACTLY equal to threshold (at === cutoff) → enrolla (silence is <=, not <)", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const thresholdMinutes = 60;
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);



    const refTime = new Date();
    const cutoff = new Date(refTime.getTime() - thresholdMinutes * 60_000);
    await seedConversationAt(org, contactId, cutoff.toISOString());

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: () => refTime });
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });
});



describe("runSilenceSweep — anti-spam reduction (multi-chat + never-inbound)", () => {
  it("contact with 2 conversations — 1 old silent + 1 RECENT (within the threshold) → DO NOT enroll", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);

    await seedConversation(org, contactId, 120);

    await seedConversation(org, contactId, 5);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.pointers_gated_out).toBe(0);
    expect(summary.enrolled).toBe(0);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });

  it("only conversation is CLOSED (human closed) and silent for more than the threshold → DO NOT join", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversationWithStatus(org, contactId, 120, "closed");

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(0);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });

  it("only conversation is ARCHIVED and silent for more than the threshold → DO NOT subscribe", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversationWithStatus(org, contactId, 120, "archived");

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(0);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });

  it("old CLOSED conversation + silent OPEN conversation (> threshold) from the same contact → enroll via OPEN", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversationWithStatus(org, contactId, 200, "closed");
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("contact whose ONLY conversation never received inbound (last_inbound_at NULL) → DO NOT enroll", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, null);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(0);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });
});



describe("isPointerEnabledForAutomaticTrigger — real SQL integration (ai_agent_versions)", () => {
  it("published + enabled=true + pointer in array → true", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org);
    await seedPublishedAgentVersion(org, { status: "published", enabled: true, pointerIds: [pointerId] });

    await expect(isPointerEnabledForAutomaticTrigger(pgGateDb(), org, pointerId)).resolves.toBe(true);
  });

  it("draft version (status='draft', unpublished) → false even with enabled=true", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org);
    await seedPublishedAgentVersion(org, { status: "draft", enabled: true, pointerIds: [pointerId] });

    await expect(isPointerEnabledForAutomaticTrigger(pgGateDb(), org, pointerId)).resolves.toBe(false);
  });

  it("published but followup.enabled=false → false", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org);
    await seedPublishedAgentVersion(org, { status: "published", enabled: false, pointerIds: [pointerId] });

    await expect(isPointerEnabledForAutomaticTrigger(pgGateDb(), org, pointerId)).resolves.toBe(false);
  });

  it("pointer enabled in one org DOES NOT leak to another org (cross-org)", async () => {
    const orgLocal = nextOrgId();
    const orgB = nextOrgId();
    await seedOrg(orgLocal);
    await seedOrg(orgB);
    const { pointerId } = await seedSilenceFlow(orgLocal);
    await seedPublishedAgentVersion(orgLocal, { status: "published", enabled: true, pointerIds: [pointerId] });

    await expect(isPointerEnabledForAutomaticTrigger(pgGateDb(), orgB, pointerId)).resolves.toBe(false);
  });
});



async function agentIdOfEnrollment(pointerId: string, contactId: string): Promise<string | null> {
  const { rows } = await pool.query<{ agent_id: string | null }>(
    `select agent_id from followup_enrollments where pointer_id = $1 and contact_id = $2`,
    [pointerId, contactId],
  );
  return rows[0]?.agent_id ?? null;
}

describe("runSilenceSweep — pins the agent_id of the agent arming the pointer (Task 8.6)", () => {
  it("an agent arming → enrollment agent_id = this agent", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const agentId = await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(1);
    expect(await agentIdOfEnrollment(pointerId, contactId)).toBe(agentId);
  });

  it(">1 agent arming the SAME pointer → pin the LOWEST agent_id (uuid asc, deterministic)", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const AGENT_LOW = "a0000000-0000-4000-8000-000000000001";
    const AGENT_HIGH = "f0000000-0000-4000-8000-000000000001";

    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId], agentId: AGENT_HIGH });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [pointerId], agentId: AGENT_LOW });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(await agentIdOfEnrollment(pointerId, contactId)).toBe(AGENT_LOW);
  });
});



const ONE_LIVE_STATUSES = "'active','waiting_reply','paused_handoff','paused_manual'";

async function countLiveForContact(org: string, contactId: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*) as n from followup_enrollments
     where organization_id = $1 and contact_id = $2
       and status in (${ONE_LIVE_STATUSES})`,
    [org, contactId],
  );
  return Number(rows[0]!.n);
}

const ONE_LIVE = "idx_followup_enrollments_one_live";

async function setOneLiveIndex(columns: string): Promise<void> {
  await pool.query(`drop index if exists ${ONE_LIVE}`);
  await pool.query(
    `create unique index if not exists ${ONE_LIVE} on followup_enrollments (${columns})
       where status in (${ONE_LIVE_STATUSES})`,
  );
}

describe("runSilenceSweep — 1 live follow-up per ORG-WIDE lead (Task 8.6, scoop from Rafael)", () => {
  it("RED→GREEN: silent contact matches 2 streams — OLD index (pointer,contact) enrolls in BOTH (spam); the NEW (org,contact) bars the 2nd", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const flow = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const flowB = await seedSilenceFlow(org, { thresholdMinutes: 30 });

    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [flow.pointerId, flowB.pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const deps = {
      db: { ...silenceSweepDb(), loadContatosComInscricaoViva: async () => new Set<string>() },
      gateDb: pgGateDb(),
      clock: CLOCK,
    };

    try {

      await setOneLiveIndex("pointer_id, contact_id");
      const red = await runSilenceSweep(deps);
      expect(red.enrolled).toBe(2);
      expect(await countLiveForContact(org, contactId)).toBe(2);


      await pool.query(`delete from followup_enrollments where contact_id = $1`, [contactId]);


      await setOneLiveIndex("organization_id, contact_id");
      const green = await runSilenceSweep(deps);
      expect(green.enrolled).toBe(1);
      expect(green.skipped_existing).toBeGreaterThanOrEqual(1);
      expect(await countLiveForContact(org, contactId)).toBe(1);
    } finally {

      await pool.query(`drop index if exists ${ONE_LIVE}`);
      await pool.query(`delete from followup_enrollments where contact_id = $1`, [contactId]);
      await setOneLiveIndex("organization_id, contact_id");
    }
  });

  it("with the pre-filter, the 2nd stream doesn't even TRY to enroll anyone who is already alive (no 23505 every minute)", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const flow = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const flowB = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    await seedPublishedAgentVersion(org, { enabled: true, pointerIds: [flow.pointerId, flowB.pointerId] });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const base = silenceSweepDb();
    const attempts: string[] = [];
    const db: SilenceSweepDb = {
      ...base,
      insertEnrollment: async (input) => {
        if (input.contact_id === contactId) attempts.push(input.pointer_id);
        return base.insertEnrollment(input);
      },
    };
    const deps = { db, gateDb: pgGateDb(), clock: CLOCK };

    const first = await runSilenceSweep(deps);
    expect(first.enrolled).toBe(1);
    expect(attempts).toHaveLength(1);
    expect(first.skipped_existing).toBeGreaterThanOrEqual(1);



    await runSilenceSweep(deps);
    await runSilenceSweep(deps);
    expect(attempts).toHaveLength(1);
    expect(await countLiveForContact(org, contactId)).toBe(1);
  });

  it("contact ALREADY live in flow A → sweep of flow B DOES NOT enroll (baseline index)", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const flow = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const flowB = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const agentId = await seedPublishedAgentVersion(org, {
      enabled: true,
      pointerIds: [flow.pointerId, flowB.pointerId],
    });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);


    await pool.query(
      `insert into followup_enrollments
         (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, agent_id)
       values ($1, $2, $3, $4, 't1', 'active', now(), $5)`,
      [org, flow.pointerId, flow.versionId, contactId, agentId],
    );

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });

    expect(await countEnrollments(flowB.pointerId, contactId)).toBe(0);
    expect(await countLiveForContact(org, contactId)).toBe(1);
    expect(summary.skipped_existing).toBeGreaterThanOrEqual(1);
  });
});



describe("dedup 0062 — >1 live enrollment for the same (org,contact) becomes 1 live + rest canceled", () => {
  it("keeps the MOST RECENT started_at; the others → cancelled/exclusivity_backfill/next_eval_at null", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const flow = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const flowB = await seedSilenceFlow(org, { thresholdMinutes: 30 });
    const contactId = await seedContact(org);

    try {


      await pool.query(`drop index if exists ${ONE_LIVE}`);
      const older = await pool.query<{ id: string }>(
        `insert into followup_enrollments
           (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, started_at)
         values ($1,$2,$3,$4,'t1','active', now(), now() - interval '2 hours') returning id`,
        [org, flow.pointerId, flow.versionId, contactId],
      );
      const newer = await pool.query<{ id: string }>(
        `insert into followup_enrollments
           (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, started_at)
         values ($1,$2,$3,$4,'t1','active', now(), now() - interval '10 minutes') returning id`,
        [org, flowB.pointerId, flowB.versionId, contactId],
      );

      await pool.query(
        `with ranked as (
           select id, row_number() over (
             partition by organization_id, contact_id
             order by started_at desc, id desc
           ) as rn
           from followup_enrollments
           where status in ('active','waiting_reply','paused_handoff')
         )
         update followup_enrollments e
         set status='cancelled', cancel_reason='exclusivity_backfill', next_eval_at=null, updated_at=now()
         from ranked where e.id = ranked.id and ranked.rn > 1`,
      );


      await setOneLiveIndex("organization_id, contact_id");

      expect(await countLiveForContact(org, contactId)).toBe(1);
      const kept = await pool.query<{ status: string }>(
        `select status from followup_enrollments where id = $1`,
        [newer.rows[0]!.id],
      );
      expect(kept.rows[0]!.status).toBe("active");
      const cancelled = await pool.query<{ status: string; cancel_reason: string; next_eval_at: string | null }>(
        `select status, cancel_reason, next_eval_at from followup_enrollments where id = $1`,
        [older.rows[0]!.id],
      );
      expect(cancelled.rows[0]!.status).toBe("cancelled");
      expect(cancelled.rows[0]!.cancel_reason).toBe("exclusivity_backfill");
      expect(cancelled.rows[0]!.next_eval_at).toBeNull();
    } finally {
      await pool.query(`drop index if exists ${ONE_LIVE}`);
      await pool.query(`delete from followup_enrollments where contact_id = $1`, [contactId]);
      await setOneLiveIndex("organization_id, contact_id");
    }
  });
});




async function seedClosed(
  org: string,
  pointerId: string,
  versionId: string,
  contactId: string,
  agoMinutes: number,
  status: "cancelled" | "completed" = "cancelled",
): Promise<void> {
  await pool.query(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, completed_at, updated_at)
     values ($1, $2, $3, $4, 't1', $5, null, now() - interval '${agoMinutes} minutes', now() - interval '${agoMinutes} minutes')`,
    [org, pointerId, versionId, contactId, status],
  );
}

describe("runSilenceSweep — reentry pause", () => {
  it("⭐ whoever completed a subscription to this stream less than the pause ago will not re-enter", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes: 60, reentryPauseMinutes: 48 * 60 });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);
    await seedClosed(org, pointerId, versionId, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_reentry_pause).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("after the entire pause without the client writing, the flow resumes", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes: 60, reentryPauseMinutes: 48 * 60 });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 49 * 60);
    await seedClosed(org, pointerId, versionId, contactId, 49 * 60);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_reentry_pause).toBe(0);
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(2);
  });

  it("the customer's most recent message restarts the count, even if the subscription ended longer ago", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes: 60, reentryPauseMinutes: 48 * 60 });
    const contactId = await seedContact(org);
    await seedClosed(org, pointerId, versionId, contactId, 60 * 60);
    await seedConversation(org, contactId, 20 * 60);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_reentry_pause).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("⭐ pause counted from the last SEND: closed 25 hours ago and the customer wrote 20 minutes ago — enter again", async () => {


    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, {
      thresholdMinutes: 10, maxSilenceMinutes: 60, reentryPauseMinutes: 24 * 60, reentryPauseBasis: "ultimo_envio",
    });
    const contactId = await seedContact(org);
    await seedClosed(org, pointerId, versionId, contactId, 25 * 60);
    await seedConversation(org, contactId, 20);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_reentry_pause).toBe(0);
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(2);
  });

  it("base control: the same situation, as of the last message, remains on pause", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, {
      thresholdMinutes: 10, maxSilenceMinutes: 60, reentryPauseMinutes: 24 * 60,
    });
    const contactId = await seedContact(org);
    await seedClosed(org, pointerId, versionId, contactId, 25 * 60);
    await seedConversation(org, contactId, 20);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_reentry_pause).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("pause counted from the last sending: closed 2 hours ago, still not entered", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, {
      thresholdMinutes: 10, maxSilenceMinutes: 60, reentryPauseMinutes: 24 * 60, reentryPauseBasis: "ultimo_envio",
    });
    const contactId = await seedContact(org);
    await seedClosed(org, pointerId, versionId, contactId, 2 * 60);
    await seedConversation(org, contactId, 20);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_reentry_pause).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });

  it("control: without configured pause, the same contact re-enters the usual threshold", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId, versionId } = await seedSilenceFlow(org, { thresholdMinutes: 60 });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);
    await seedClosed(org, pointerId, versionId, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(2);
  });

  it("whoever has never gone through the flow enters the usual threshold, with a configured pause", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60, reentryPauseMinutes: 48 * 60 });
    const contactId = await seedContact(org);
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.enrolled).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });
});

describe("runSilenceSweep — person in charge of the conversation", () => {
  it("⭐ contact in force_human is not subscribed to a flow without handoff_policy='allow'", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60, handoffPolicy: "cancel" });
    const contactId = await seedContact(org, { forceHuman: true });
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_human_owned).toBe(1);
    expect(await countEnrollments(pointerId, contactId)).toBe(0);
  });

  it("control: with handoff_policy='allow' the flow was made to run with the person — sign up", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 60, handoffPolicy: "allow" });
    const contactId = await seedContact(org, { forceHuman: true });
    await seedConversation(org, contactId, 90);

    const summary = await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(summary.skipped_human_owned).toBe(0);
    expect(await countEnrollments(pointerId, contactId)).toBe(1);
  });
});

describe("runSilenceSweep — ceiling of silence", () => {
  it("⭐ with a ceiling of 60 minutes, anyone who has been silent for 20 minutes enters and anyone who has been silent for 3 hours is left out", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const { pointerId } = await seedSilenceFlow(org, { thresholdMinutes: 10, maxSilenceMinutes: 60 });
    const inRange = await seedContact(org);
    await seedConversation(org, inRange, 20);
    const old = await seedContact(org);
    await seedConversation(org, old, 180);

    await runSilenceSweep({ db: silenceSweepDb(), gateDb: pgGateDb(), clock: CLOCK });
    expect(await countEnrollments(pointerId, inRange)).toBe(1);
    expect(await countEnrollments(pointerId, old)).toBe(0);
  });
});
