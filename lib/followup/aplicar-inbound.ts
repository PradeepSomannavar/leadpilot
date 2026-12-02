
import type { SupabaseClient } from "@supabase/supabase-js";

import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { ehOperante } from "@/lib/organizacao/operante";

import { enviarTextoFixoPendente } from "./enviar-texto-fixo";
import {
  aplicarRespostaInbound,
  avancarEnrollmentAtivo,
  createSupabaseAdminClient,
  type TickDeps,
} from "./engine";
import type { EnrollmentRow } from "./node-handlers";

export type SinalDeInboundFollowup = {
  organizationId: string;
  contactId: string;
  texto?: string | null;
};

export function textoDoPayloadInbound(payload: Record<string, unknown> | null | undefined): string {
  const preview = payload?.body_preview;
  if (typeof preview === "string" && preview.trim()) return preview.trim();
  const body = payload?.body;
  if (typeof body === "string" && body.trim()) return body.trim();
  return "";
}

function tickDepsOf(admin: SupabaseClient): TickDeps {
  return {
    db: createSupabaseAdminClient(admin),
    clock: () => new Date(),
    enqueueJob: async (job) => {
      const { error } = await admin.from("job_queue").insert({
        organization_id: job.organization_id,
        contact_id: job.contact_id,
        kind: "followup_turn",
        payload: job.payload,
      });
      if (error) throw new Error(error.message);
    },
  };
}


export function inboundEhDestaPergunta(enviadaEm: string, waitSince: string): boolean {
  return enviadaEm >= waitSince;
}

type ResolvedInbound = { texto: string; enviadaEm: string | null };

async function lastInboundOfContact(
  admin: SupabaseClient,
  orgId: string,
  contactIds: string[],
): Promise<ResolvedInbound> {
  const { data, error } = await admin
    .from("messages")
    .select("body, sent_at")
    .eq("organization_id", orgId)
    .in("contact_id", contactIds)
    .eq("direction", "inbound")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const text = typeof data?.body === "string" ? data.body.trim() : "";
  const enviadaEm = typeof data?.sent_at === "string" ? data.sent_at : null;
  return { texto: text, enviadaEm };
}

async function aplicarTextoAosEnrollmentsEmEspera(
  admin: SupabaseClient,
  orgId: string,
  contactIds: string[],
  textLocal: string,
  enviadaEm: string | null,
  deps: TickDeps,
): Promise<number> {
  const { data, error } = await admin
    .from("followup_enrollments")
    .select("*")
    .eq("organization_id", orgId)
    .in("contact_id", contactIds)
    .eq("status", "waiting_reply");
  if (error) throw new Error(error.message);
  let applied = 0;
  for (const row of data ?? []) {
    const enrollment = row as EnrollmentRow;
    // Sem sent_at não dá pra saber se a mensagem é desta pergunta — fail-closed
    // (igual ao relógio): não avança com texto velho.
    if (!enviadaEm || !inboundEhDestaPergunta(enviadaEm, enrollment.updated_at)) continue;
    await aplicarRespostaInbound(deps, enrollment, textLocal);
    applied++;
  }
  return applied;
}


export async function avancarFollowupsAtivosDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<void> {
  const contactIds = await idsDoContatoEGemeos(admin, organizationId, contactId);
  const deps = tickDepsOf(admin);
  for (let i = 0; i < 6; i++) {
    const now = new Date().toISOString();
    const { data: live, error: liveErr } = await admin
      .from("followup_enrollments")
      .select("*")
      .eq("organization_id", organizationId)
      .in("contact_id", contactIds)
      .eq("status", "active")
      .lte("next_eval_at", now)
      .limit(8);
    if (liveErr) throw new Error(liveErr.message);
    for (const row of live ?? []) {
      await avancarEnrollmentAtivo(deps, row as EnrollmentRow);
    }
    const sent = await enviarTextoFixoPendente(admin, contactIds);
    if (!(live?.length) && !sent) break;
  }
}

export async function aplicarTextoNosFollowups(
  admin: SupabaseClient,
  signal: SinalDeInboundFollowup,
): Promise<void> {

  const { data: org, error: orgErr } = await admin
    .from("organizations")
    .select("status")
    .eq("id", signal.organizationId)
    .maybeSingle();
  if (orgErr) throw new Error(orgErr.message);
  if (!ehOperante((org as { status?: string } | null)?.status)) return;



  const { data: contact, error: contactErr } = await admin
    .from("contacts")
    .select("is_personal")
    .eq("organization_id", signal.organizationId)
    .eq("id", signal.contactId)
    .maybeSingle();
  if (contactErr) throw new Error(contactErr.message);
  if ((contact as { is_personal?: boolean } | null)?.is_personal === true) return;

  const contactIds = await idsDoContatoEGemeos(admin, signal.organizationId, signal.contactId);
  const last = await lastInboundOfContact(admin, signal.organizationId, contactIds);
  const textLocal2 = (signal.texto?.trim() || last.texto).trim();
  if (!textLocal2) return;
  const enviadaEm = last.enviadaEm;
  const deps = tickDepsOf(admin);



  for (let i = 0; i < 6; i++) {
    const appliedLocal = await aplicarTextoAosEnrollmentsEmEspera(
      admin,
      signal.organizationId,
      contactIds,
      textLocal2,
      enviadaEm,
      deps,
    );
    const nowLocal = new Date().toISOString();
    const { data: liveLocal, error: liveErrLocal } = await admin
      .from("followup_enrollments")
      .select("*")
      .eq("organization_id", signal.organizationId)
      .in("contact_id", contactIds)
      .eq("status", "active")
      .lte("next_eval_at", nowLocal)
      .limit(8);
    if (liveErrLocal) throw new Error(liveErrLocal.message);
    for (const row of liveLocal ?? []) {
      await avancarEnrollmentAtivo(deps, row as EnrollmentRow);
    }
    const sentLocal = await enviarTextoFixoPendente(admin, contactIds);
    if (!appliedLocal && !(liveLocal?.length) && !sentLocal) break;
  }
}
