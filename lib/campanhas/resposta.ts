
import type { SupabaseClient } from "@supabase/supabase-js";

import { ATRIBUICAO_PADRAO_HORAS, janelaDeAtribuicaoMs, lerConfiguracao } from "./configuracao";


export const JANELA_DE_ATRIBUICAO_MS = ATRIBUICAO_PADRAO_HORAS * 60 * 60 * 1000;


const PROMOTABLE = new Set(["sent", "delivered", "read"]);

export interface DestinatarioCandidato {
  id: string;
  status: string;
  sent_at: string | null;
  replied_at: string | null;
}


export function destinatarioQueEssaRespostaFecha(
  candidates: readonly DestinatarioCandidato[],
  receivedAt: Date,
  windowMs: number = JANELA_DE_ATRIBUICAO_MS,
): DestinatarioCandidato | null {
  const minimum = receivedAt.getTime() - windowMs;
  let chosen: DestinatarioCandidato | null = null;
  let mostRecent = -Infinity;

  for (const c of candidates) {
    if (c.replied_at !== null) continue;
    if (!c.sent_at) continue;
    if (!PROMOTABLE.has(c.status)) continue;
    const when = new Date(c.sent_at).getTime();
    if (Number.isNaN(when)) continue;


    if (when > receivedAt.getTime()) continue;
    if (when < minimum) continue;
    if (when > mostRecent) {
      mostRecent = when;
      chosen = c;
    }
  }

  return chosen;
}

export interface ResumoDaResposta {

  atribuiu: boolean;

  optOut: number;
}


export async function aplicarRespostaNaCampanha(
  admin: SupabaseClient,
  entry: { organizationId: string; contactId: string; recebidoEm: Date },
): Promise<ResumoDaResposta> {
  const { organizationId, contactId, recebidoEm: receivedAt } = entry;



  const { data: contact, error: contactError } = await admin
    .from("contacts")
    .select("is_personal")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  if (contactError) throw new Error(`campaign reply: reading the contact — ${contactError.message}`);
  if ((contact as { is_personal?: boolean } | null)?.is_personal === true) {
    return { atribuiu: false, optOut: 0 };
  }



  const { data: org } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  const windowMs = janelaDeAtribuicaoMs(lerConfiguracao((org as { settings?: unknown } | null)?.settings));
  const minimum = new Date(receivedAt.getTime() - windowMs).toISOString();

  const { data, error } = await admin
    .from("campaign_recipients")
    .select("id, status, sent_at, replied_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .is("replied_at", null)
    .not("sent_at", "is", null)
    .gte("sent_at", minimum)
    .order("sent_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(`campaign reply: read — ${error.message}`);

  const target = destinatarioQueEssaRespostaFecha(
    (data ?? []) as unknown as DestinatarioCandidato[],
    receivedAt,
    windowMs,
  );

  let assigned = false;
  if (target) {
    const { data: stamped } = await admin
      .from("campaign_recipients")
      .update({ replied_at: receivedAt.toISOString(), status: "replied" })
      .eq("id", target.id)
      .is("replied_at", null)
      .select("id");
    assigned = (stamped ?? []).length > 0;
  }

  const optOut = await closeByOptOut(admin, organizationId, contactId, receivedAt);
  return { atribuiu: assigned, optOut };
}


async function closeByOptOut(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  now: Date,
): Promise<number> {
  const { data: contact } = await admin
    .from("contacts")
    .select("is_blocked")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  if (!(contact as { is_blocked?: boolean } | null)?.is_blocked) return 0;

  const { data } = await admin
    .from("campaign_recipients")
    .update({
      status: "opted_out",
      opted_out_at: now.toISOString(),
      eligibility_status: "excluded",
      exclusion_reason: "opt_out",
    })
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .in("status", ["pending", "queued", "sending", "sent", "delivered", "read", "replied"])
    .select("id");
  return (data ?? []).length;
}
