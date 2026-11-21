import type { SupabaseClient } from "@supabase/supabase-js";

import { proximaAberturaDoFollowup } from "@/lib/agent-engine/agent/janela-de-followup";
import { janelaDeEnvioAberta, proximaAberturaDaJanela } from "@/lib/agent-engine/pacing/engine";
import { knobsDoCanal } from "@/lib/automation/janela-do-canal";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

/**
 * As DUAS réguas de horário do follow-up, agora também no atalho INLINE
 * (`enviarTextoFixoPendente` — o "sem cron e sem agent-worker").
 */
export interface AdiamentoPorJanela {
  /** Instante da próxima abertura — vira `run_after` do job e `until` do enrollment. */
  until: Date;
  /** `outside_window` (canal) ou `followup_send_window` (faixa do agente). */
  reason: string;
}

export interface EntradaDaJanela {
  organizationId: string;
  contactId: string;
  conversationId: string;
  enrollmentId: string;
  /** Injetável para teste — o default é o relógio real. */
  agora?: Date;
}

/** `null` = a conversa não tem canal associado (não há janela do canal a consultar). */
export async function canalDaConversa(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  contactId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("conversations")
    .select("channel_session_id")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .eq("contact_id", contactId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const sessao = (data as { channel_session_id?: string | null } | null)?.channel_session_id;
  return typeof sessao === "string" && sessao !== "" ? sessao : null;
}

/**
 * A configuração PUBLICADA do follow-up do agente pinado no enrollment — o
 * espelho em Supabase de `followupPublicadoDoEnrollment` …
 */
export async function followupPublicadoSupabase(
  admin: SupabaseClient,
  organizationId: string,
  enrollmentId: string,
): Promise<unknown | null> {
  const { data: inscricao, error: falhaInscricao } = await admin
    .from("followup_enrollments")
    .select("agent_id")
    .eq("organization_id", organizationId)
    .eq("id", enrollmentId)
    .maybeSingle();
  if (falhaInscricao) throw new Error(falhaInscricao.message);
  const agentId = (inscricao as { agent_id?: string | null } | null)?.agent_id;
  if (typeof agentId !== "string" || agentId === "") return null;

  const { data: agente, error: falhaAgente } = await admin
    .from("ai_agents")
    .select("published_version_id")
    .eq("organization_id", organizationId)
    .eq("id", agentId)
    .maybeSingle();
  if (falhaAgente) throw new Error(falhaAgente.message);
  const versionId = (agente as { published_version_id?: string | null } | null)?.published_version_id;
  if (typeof versionId !== "string" || versionId === "") return null;

  const { data: versao, error: falhaVersao } = await admin
    .from("ai_agent_versions")
    .select("followup")
    .eq("organization_id", organizationId)
    .eq("id", versionId)
    .maybeSingle();
  if (falhaVersao) throw new Error(falhaVersao.message);
  return (versao as { followup?: unknown } | null)?.followup ?? null;
}

/** Teto do laço que compõe as réguas: cada volta pula para uma abertura, então 8 é folga larga. */
const MAX_VOLTAS = 8;

/**
 * `null` = pode enviar AGORA. Caso contrário, o PRIMEIRO instante em que as
 * DUAS réguas estão abertas ao mesmo tempo, e qual delas fechou por último.
 */
export async function decidirAdiamentoPorJanela(
  admin: SupabaseClient,
  entrada: EntradaDaJanela,
): Promise<AdiamentoPorJanela | null> {
  const agora = entrada.agora ?? new Date();

  const sessionId = await canalDaConversa(
    admin,
    entrada.organizationId,
    entrada.conversationId,
    entrada.contactId,
  );
  const knobs = sessionId === null ? null : await knobsDoCanal(admin, entrada.organizationId, sessionId);

  const followup = await followupPublicadoSupabase(admin, entrada.organizationId, entrada.enrollmentId);
  let fuso: string | null = null;
  if (followup !== null) {
    const { data: org, error: falhaOrg } = await admin
      .from("organizations")
      .select("timezone")
      .eq("id", entrada.organizationId)
      .maybeSingle();
    if (falhaOrg) throw new Error(falhaOrg.message);
    fuso = fusoUtilizavel((org as { timezone?: string | null } | null)?.timezone);
  }

  let instante = agora;
  let motivo: string | null = null;
  let antesDaAberturaDoCanal = agora;
  for (let volta = 0; volta < MAX_VOLTAS; volta += 1) {
    if (knobs !== null && !janelaDeEnvioAberta(instante, knobs)) {
      antesDaAberturaDoCanal = instante;
      instante = proximaAberturaDaJanela(instante, knobs, false, () => 0);
      motivo = "outside_window";
      continue;
    }
    const aberturaDaFaixa = fuso === null ? null : proximaAberturaDoFollowup(followup, fuso, instante);
    if (aberturaDaFaixa !== null) {
      instante = aberturaDaFaixa;
      motivo = "followup_send_window";
      continue;
    }
    if (motivo === null) return null;
    const until =
      motivo === "outside_window" && knobs !== null
        ? proximaAberturaDaJanela(antesDaAberturaDoCanal, knobs)
        : instante;
    return { until, reason: motivo };
  }
  // As réguas não concordaram em MAX_VOLTAS aberturas (configuração disjunta,
  // ex.: canal 8h–12h e faixa 14h–18h).
  return { until: instante, reason: motivo ?? "outside_window" };
}
