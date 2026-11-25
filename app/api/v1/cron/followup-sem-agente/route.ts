/** THE PUBLISHED FLOW THAT WILL NEVER TRIGGER. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";
import {
  createSupabaseFollowupGateDb,
  exigeAgente,
  fluxoPedeAgente,
  type FollowupGateDb,
} from "@/lib/followup/agent-followup-gate";

export const dynamic = "force-dynamic";

/** Cap per run. Runs hourly; whatever is left comes back on the next one. */
const LIMITE_DA_VARREDURA = 500;

const KIND = "followup_sem_agente";

/** The trigger in plain words — the notice never shows `stage_change` to anyone. */
const COMO_DISPARA: Record<string, string> = {
  silence: "after a while without the contact replying",
  stage_change: "when a deal enters a pipeline stage",
  case_opened: "when a conversation is opened",
  appointment_no_show: "when someone confirms the contact didn't show up",
  inbound_after_silence: "when the contact writes again after a while without talking",
  lead_created: "when a deal is created",
};

interface PonteiroDesarmado {
  id: string;
  organization_id: string;
  name: string;
  kind: string;
  active_version_id: string | null;
}

export function corpoDoAviso(nome: string, kind: string): string {
  const quando = COMO_DISPARA[kind] ?? "by the configured trigger";
  return (
    `The «${nome}» flow is published and would trigger ${quando} — but no published agent arms it, so no contact enters. Open AI › Agents, choose the agent that serves this number, check «${nome}» under "follow-ups it arms" and publish the version. This warning resolves itself once the link exists.`
  );
}

/** No graph (or an unreadable graph) fails closed: the notice is still the right one. */
function ponteiroAindaPedeAgente(graph: unknown | undefined): boolean {
  if (graph == null || typeof graph !== "object") return true;
  const nodes = (graph as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return true;
  return fluxoPedeAgente({ nodes });
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();

  const { data, error } = await admin
    .from("followup_flow_pointers")
    .select("id, organization_id, name, trigger_config, active_version_id")
    .eq("status", "active")
    .limit(LIMITE_DA_VARREDURA);

  if (error) {
    logger.error("[followup-sem-agente] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch published flows.", 500, { requestId });
  }

  // The cut by kind happens HERE, and not in PostgREST, so the vocabulary
  // lives in one place (`GATILHOS_QUE_EXIGEM_AGENTE`).
  const candidatos: PonteiroDesarmado[] = (data ?? []).flatMap((linha) => {
    const cfg = linha.trigger_config as { kind?: unknown } | null;
    const kind = typeof cfg?.kind === "string" ? cfg.kind : "manual";
    return exigeAgente(kind)
      ? [{
          id: linha.id as string,
          organization_id: linha.organization_id as string,
          name: linha.name as string,
          kind,
          active_version_id: typeof linha.active_version_id === "string" ? linha.active_version_id : null,
        }]
      : [];
  });

  // One agent read per ORGANIZATION, not per flow: `loadEnabled…` scans
  // the whole org's published versions, and a clinic with four models …
  const gateDb: FollowupGateDb = createSupabaseFollowupGateDb(admin);
  const armadosPorOrg = new Map<string, Set<string>>();
  for (const orgId of new Set(candidatos.map((c) => c.organization_id))) {
    try {
      const agentes = await gateDb.loadEnabledPublishedFollowupAgents(orgId);
      armadosPorOrg.set(orgId, new Set(agentes.flatMap((a) => a.pointerIds)));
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

  const grafosPorVersao = new Map<string, unknown>();
  const versaoIds = [...new Set(candidatos.map((c) => c.active_version_id).filter((id): id is string => id !== null))];
  if (versaoIds.length > 0) {
    const { data: versoes, error: erroGrafo } = await admin
      .from("followup_flow_versions")
      .select("id, graph")
      .in("id", versaoIds);
    if (erroGrafo) {
      logger.error("[followup-sem-agente] grafos publicados não puderam ser lidos", {
        error: erroGrafo.message,
        requestId,
      });
    } else {
      for (const v of versoes ?? []) {
        grafosPorVersao.set(v.id as string, (v as { graph: unknown }).graph);
      }
    }
  }

  let abertos = 0;
  let jaAbertos = 0;
  let fechados = 0;

  for (const ponteiro of candidatos) {
    const armados = armadosPorOrg.get(ponteiro.organization_id);
    if (!armados) continue; // the agent read failed; try again on the next run

    const { data: avisoAberto } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", ponteiro.organization_id)
      .eq("kind", KIND)
      .eq("ref_id", ponteiro.id)
      .eq("status", "open")
      .maybeSingle();

    const armadoPorAgente = armados.has(ponteiro.id);
    const pedeAgente =
      ponteiro.kind === "appointment_no_show" ||
      ponteiroAindaPedeAgente(grafosPorVersao.get(ponteiro.active_version_id ?? ""));
    if (armadoPorAgente || !pedeAgente) {
      // The link appeared, or the graph is only fixed text: the notice lost its subject.
      if (!avisoAberto) continue;
      const { error: erroFechar } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved" })
        .eq("id", avisoAberto.id)
        .eq("organization_id", ponteiro.organization_id);
      if (erroFechar) {
        logger.error("[followup-sem-agente] aviso não pôde ser fechado", {
          pointer_id: ponteiro.id,
          error: erroFechar.message,
          requestId,
        });
        continue;
      }
      fechados += 1;
      continue;
    }

    if (avisoAberto) {
      jaAbertos += 1;
      continue;
    }

    const { error: erroAviso } = await admin.from("agent_inbox_items").insert({
      organization_id: ponteiro.organization_id,
      kind: KIND,
      // `warn` and not `critical`: nothing is down, and red is for what
      // is.
      severity: "warn",
      title: `The «${ponteiro.name}» follow-up isn't triggering`,
      body: corpoDoAviso(ponteiro.name, ponteiro.kind),
      ref_kind: "followup_flow",
      ref_id: ponteiro.id,
    });

    if (erroAviso) {
      logger.error("[followup-sem-agente] aviso não foi aberto", {
        pointer_id: ponteiro.id,
        organization_id: ponteiro.organization_id,
        error: erroAviso.message,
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
      metadata: { abertos, fechados, examinados: candidatos.length },
    });
  }

  return ok(
    { examinados: candidatos.length, abertos, fechados, ja_abertos: jaAbertos },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
