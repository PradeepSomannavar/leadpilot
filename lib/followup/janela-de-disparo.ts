import type { SupabaseClient } from "@supabase/supabase-js";

import { proximaAberturaDoFollowup } from "@/lib/agent-engine/agent/janela-de-followup";
import { janelaDeEnvioAberta, proximaAberturaDaJanela } from "@/lib/agent-engine/pacing/engine";
import { channelKnobs } from "@/lib/automation/janela-do-canal";
import { fusoUtilizavel } from "@/lib/tempo/fusos";


export interface AdiamentoPorJanela {

  until: Date;

  reason: string;
}

export interface EntradaDaJanela {
  organizationId: string;
  contactId: string;
  conversationId: string;
  enrollmentId: string;

  agora?: Date;
}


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
  const session = (data as { channel_session_id?: string | null } | null)?.channel_session_id;
  return typeof session === "string" && session !== "" ? session : null;
}


export async function followupPublicadoSupabase(
  admin: SupabaseClient,
  organizationId: string,
  enrollmentId: string,
): Promise<unknown | null> {
  const { data: enrollment, error: failureEnrollment } = await admin
    .from("followup_enrollments")
    .select("agent_id")
    .eq("organization_id", organizationId)
    .eq("id", enrollmentId)
    .maybeSingle();
  if (failureEnrollment) throw new Error(failureEnrollment.message);
  const agentId = (enrollment as { agent_id?: string | null } | null)?.agent_id;
  if (typeof agentId !== "string" || agentId === "") return null;

  const { data: agent, error: failureAgent } = await admin
    .from("ai_agents")
    .select("published_version_id")
    .eq("organization_id", organizationId)
    .eq("id", agentId)
    .maybeSingle();
  if (failureAgent) throw new Error(failureAgent.message);
  const versionId = (agent as { published_version_id?: string | null } | null)?.published_version_id;
  if (typeof versionId !== "string" || versionId === "") return null;

  const { data: version, error: failureVersion } = await admin
    .from("ai_agent_versions")
    .select("followup")
    .eq("organization_id", organizationId)
    .eq("id", versionId)
    .maybeSingle();
  if (failureVersion) throw new Error(failureVersion.message);
  return (version as { followup?: unknown } | null)?.followup ?? null;
}


const MAX_RETURNS = 8;


export async function decidirAdiamentoPorJanela(
  admin: SupabaseClient,
  input: EntradaDaJanela,
): Promise<AdiamentoPorJanela | null> {
  const now = input.agora ?? new Date();

  const sessionId = await canalDaConversa(
    admin,
    input.organizationId,
    input.conversationId,
    input.contactId,
  );
  const knobs = sessionId === null ? null : await channelKnobs(admin, input.organizationId, sessionId);

  const followup = await followupPublicadoSupabase(admin, input.organizationId, input.enrollmentId);
  let timeZone: string | null = null;
  if (followup !== null) {
    const { data: org, error: failureOrg } = await admin
      .from("organizations")
      .select("timezone")
      .eq("id", input.organizationId)
      .maybeSingle();
    if (failureOrg) throw new Error(failureOrg.message);
    timeZone = fusoUtilizavel((org as { timezone?: string | null } | null)?.timezone);
  }

  let instant = now;
  let reasonLocal: string | null = null;
  let beforeFromOpeningOfChannel = now;
  for (let returnValue = 0; returnValue < MAX_RETURNS; returnValue += 1) {
    if (knobs !== null && !janelaDeEnvioAberta(instant, knobs)) {
      beforeFromOpeningOfChannel = instant;
      instant = proximaAberturaDaJanela(instant, knobs, false, () => 0);
      reasonLocal = "outside_window";
      continue;
    }
    const openingFromRange = timeZone === null ? null : proximaAberturaDoFollowup(followup, timeZone, instant);
    if (openingFromRange !== null) {
      instant = openingFromRange;
      reasonLocal = "followup_send_window";
      continue;
    }
    if (reasonLocal === null) return null;
    const until =
      reasonLocal === "outside_window" && knobs !== null
        ? proximaAberturaDaJanela(beforeFromOpeningOfChannel, knobs)
        : instant;
    return { until, reason: reasonLocal };
  }


  return { until: instant, reason: reasonLocal ?? "outside_window" };
}
