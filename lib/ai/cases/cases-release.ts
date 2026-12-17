
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export type CaseSwitchState = "ligada" | "desligada" | "indefinida";

export interface CaseAvailability {
  estado: CaseSwitchState;

  rascunhoLigado: boolean;

  agenteUnicoId: string | null;

  agentes: number;
}

export const UNKNOWN_CASE_AVAILABILITY: CaseAvailability = {
  estado: "indefinida",
  rascunhoLigado: false,
  agenteUnicoId: null,
  agentes: 0,
};

interface AgentRow {
  id: string;
  published_version_id: string | null;
}

interface VersionRow {
  id: string;
  agent_id: string;
  status: string | null;
  cases_enabled: boolean | null;
}


export async function readCaseAvailability(
  client: SupabaseClient,
  organizationId: string,
): Promise<CaseAvailability> {
  const { data: agents, error: agentsError } = await client
    .from("ai_agents")
    .select("id, published_version_id")
    .eq("organization_id", organizationId)
    .is("archived_at", null);
  if (agentsError) {
    logger.error("[ai/cases] não consegui listar os agentes — a tela não pode dizer que a chave está desligada", {
      organization_id: organizationId,
      detail: agentsError.message.slice(0, 200),
    });
    return UNKNOWN_CASE_AVAILABILITY;
  }
  const liveItems = (agents ?? []) as AgentRow[];

  const { data: versions, error: versionsError } = await client
    .from("ai_agent_versions")
    .select("id, agent_id, status, cases_enabled")
    .eq("organization_id", organizationId)
    .eq("cases_enabled", true);
  if (versionsError) {
    logger.error("[ai/cases] não consegui ler as versões dos agentes — a tela não pode dizer que a chave está desligada", {
      organization_id: organizationId,
      detail: versionsError.message.slice(0, 200),
    });
    return UNKNOWN_CASE_AVAILABILITY;
  }
  const all = (versions ?? []) as VersionRow[];
  const byId = new Map(all.map((v) => [v.id, v]));
  const liveAgents = new Set(liveItems.map((a) => a.id));


  const enabled = liveItems.some(
    (a) => a.published_version_id !== null && byId.get(a.published_version_id)?.cases_enabled === true,
  );
  if (enabled) {
    return { estado: "ligada", rascunhoLigado: false, agenteUnicoId: null, agentes: liveItems.length };
  }

  const enabledDraft = all.some(
    (v) => v.status === "draft" && v.cases_enabled === true && liveAgents.has(v.agent_id),
  );

  return {
    estado: "desligada",
    rascunhoLigado: enabledDraft,


    agenteUnicoId: liveItems.length === 1 ? (liveItems[0]?.id ?? null) : null,
    agentes: liveItems.length,
  };
}

export type EmptyCasesReason = "sem_agente" | "chave_desligada" | "falta_publicar";

export interface EmptyCasesNotice {
  motivo: EmptyCasesReason;

  href: string | null;
  alvo: "agente" | "lista";

  podeEditar: boolean;
}

export interface ReaderPermissions {

  podeVerAgente: boolean;

  podeEditar: boolean;
}


export function emptyCasesNotice(
  release: CaseAvailability,
  permissions: ReaderPermissions,
): EmptyCasesNotice | null {
  if (release.estado !== "desligada") return null;

  const target: "agente" | "lista" = release.agenteUnicoId !== null ? "agente" : "lista";


  const href = permissions.podeVerAgente
    ? target === "agente"
      ? `/app/ai/agents/${release.agenteUnicoId}#cases_enabled`
      : "/app/ai/agents"
    : null;

  const reason: EmptyCasesReason =
    release.agentes === 0 ? "sem_agente" : release.rascunhoLigado ? "falta_publicar" : "chave_desligada";

  return { motivo: reason, href, alvo: target, podeEditar: permissions.podeEditar };
}
