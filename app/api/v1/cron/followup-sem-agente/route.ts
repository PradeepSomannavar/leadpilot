/** THE PUBLISHED FLOW THAT WILL NEVER TRIGGER. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import {
  createSupabaseFollowupGateDb,
  requiresAgent,
  flowRequiresAgent,
  type FollowupGateDb,
} from "@/lib/followup/agent-followup-gate";

export const dynamic = "force-dynamic";

/** Cap per run. Runs hourly; whatever is left comes back on the next one. */
const SWEEP_LIMIT = 500;

const KIND = "followup_sem_agente";

/** The trigger in plain words — the notice never shows `stage_change` to anyone. */
const HOW_IT_TRIGGERS: Record<string, string> = {
  silence: "after a while without the contact replying",
  stage_change: "when a deal enters a pipeline stage",
  case_opened: "when a conversation is opened",
  appointment_no_show: "when someone confirms the contact didn't show up",
  inbound_after_silence: "when the contact writes again after a while without talking",
  lead_created: "when a deal is created",
};

interface UnarmedPointer {
  id: string;
  organization_id: string;
  name: string;
  kind: string;
  active_version_id: string | null;
}

export function corpoDoAviso(name: string, kind: string): string {
  const when = HOW_IT_TRIGGERS[kind] ?? "by the configured trigger";
  return (
    `The «${name}» flow is published and would trigger ${when} — but no published agent arms it, so no contact enters. Open AI › Agents, choose the agent that serves this number, check «${name}» under "follow-ups it arms" and publish the version. This warning resolves itself once the link exists.`
  );
}

/** No graph (or an unreadable graph) fails closed: the notice is still the right one. */
function pointerStillNeedsAgent(graph: unknown | undefined): boolean {
  if (graph == null || typeof graph !== "object") return true;
  const nodes = (graph as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return true;
  return flowRequiresAgent({ nodes });
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();

  const { data, error } = await admin
    .from("followup_flow_pointers")
    .select("id, organization_id, name, trigger_config, active_version_id")
    .eq("status", "active")
    .limit(SWEEP_LIMIT);

  if (error) {
    logger.error("[followup-sem-agente] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch published flows.", 500, { requestId });
  }

  // The cut by kind happens HERE, and not in PostgREST, so the vocabulary
  // lives in one place (`GATILHOS_QUE_EXIGEM_AGENTE`).
  const candidates: UnarmedPointer[] = (data ?? []).flatMap((row) => {
    const cfg = row.trigger_config as { kind?: unknown } | null;
    const kind = typeof cfg?.kind === "string" ? cfg.kind : "manual";
    return requiresAgent(kind)
      ? [{
          id: row.id as string,
          organization_id: row.organization_id as string,
          name: row.name as string,
          kind,
          active_version_id: typeof row.active_version_id === "string" ? row.active_version_id : null,
        }]
      : [];
  });

  // One agent read per ORGANIZATION, not per flow: `loadEnabled…` scans
  // the whole org's published versions, and a clinic with four models …
  const gateDb: FollowupGateDb = createSupabaseFollowupGateDb(admin);
  const armedByOrg = new Map<string, Set<string>>();
  for (const orgId of new Set(candidates.map((c) => c.organization_id))) {
    try {
      const agents = await gateDb.loadEnabledPublishedFollowupAgents(orgId);
      armedByOrg.set(orgId, new Set(agents.flatMap((a) => a.pointerIds)));
    } catch (err) {
      // An organization that failed doesn't become "unarmed": without the agent read
      // nothing is known, and opening a notice in the dark is worse than not notifying.
      logger.error("[followup-sem-agente] agentes da organização não puderam ser lidos", {
        organization_id: orgId,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  const graphsByVersion = new Map<string, unknown>();
  const versionIds = [...new Set(candidates.map((c) => c.active_version_id).filter((id): id is string => id !== null))];
  if (versionIds.length > 0) {
    const { data: versions, error: graphError } = await admin
      .from("followup_flow_versions")
      .select("id, graph")
      .in("id", versionIds);
    if (graphError) {
      logger.error("[followup-sem-agente] grafos publicados não puderam ser lidos", {
        error: graphError.message,
        requestId,
      });
    } else {
      for (const v of versions ?? []) {
        graphsByVersion.set(v.id as string, (v as { graph: unknown }).graph);
      }
    }
  }

  let abertos = 0;
  let jaAbertos = 0;
  let fechados = 0;

  for (const pointer of candidates) {
    const armed = armedByOrg.get(pointer.organization_id);
    if (!armed) continue; // the agent read failed; try again on the next run

    const { data: openNotice } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", pointer.organization_id)
      .eq("kind", KIND)
      .eq("ref_id", pointer.id)
      .eq("status", "open")
      .maybeSingle();

    const armedByAgent = armed.has(pointer.id);
    const needsAgent =
      pointer.kind === "appointment_no_show" ||
      pointerStillNeedsAgent(graphsByVersion.get(pointer.active_version_id ?? ""));
    if (armedByAgent || !needsAgent) {
      // The link appeared, or the graph is only fixed text: the notice lost its subject.
      if (!openNotice) continue;
      const { error: closeError } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved" })
        .eq("id", openNotice.id)
        .eq("organization_id", pointer.organization_id);
      if (closeError) {
        logger.error("[followup-sem-agente] aviso não pôde ser fechado", {
          pointer_id: pointer.id,
          error: closeError.message,
          requestId,
        });
        continue;
      }
      fechados += 1;
      continue;
    }

    if (openNotice) {
      jaAbertos += 1;
      continue;
    }

    const { error: noticeError } = await admin.from("agent_inbox_items").insert({
      organization_id: pointer.organization_id,
      kind: KIND,
      // `warn` and not `critical`: nothing is down, and red is for what
      // is.
      severity: "warn",
      title: `The «${pointer.name}» follow-up isn't triggering`,
      body: corpoDoAviso(pointer.name, pointer.kind),
      ref_kind: "followup_flow",
      ref_id: pointer.id,
    });

    if (noticeError) {
      logger.error("[followup-sem-agente] aviso não foi aberto", {
        pointer_id: pointer.id,
        organization_id: pointer.organization_id,
        error: noticeError.message,
        requestId,
      });
      continue;
    }
    abertos += 1;
  }

  // A run that changed nothing is NOT a mutation and isn't audited (CLAUDE.md §Audit
  // log, watched by `cron-audita-so-quando-ha-efeito.test.ts`).
  if (abertos > 0 || fechados > 0) {
    await audit({
      action: "ai.followup_sem_agente_reconciliado",
      resourceType: "followup_flow_pointer",
      requestId,
      metadata: { abertos, fechados, examinados: candidates.length },
    });
  }

  return ok(
    { examinados: candidates.length, abertos, fechados, ja_abertos: jaAbertos },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
