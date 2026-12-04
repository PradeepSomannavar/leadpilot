import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deriveLgpdFromContact,
  isLegalBasisValid,
} from "@/lib/agent-engine/guardrails/lgpd/legal-basis";
import { ehContatoDaEquipe } from "@/lib/contacts/tags-da-equipe";
import { ehContatoInterno } from "@/lib/contacts/tags-internas";
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";
import { tagsDaEquipeDaOrg, tagsInternasDaOrg } from "@/lib/schemas/settings";
import { ProspectingError } from "./provider";

export interface ProspectingDelivery {
  organizationId: string;
  candidateId: string;
  conversationId: string;
}
export interface ContatoDaProspeccao {
  is_blocked?: boolean;
  force_human?: boolean;
  is_anonymized: boolean;
  source: string | null;
  consent: Record<string, unknown> | null;
  is_personal?: boolean;
  ai_opt_out?: boolean;
  tags?: readonly string[] | null;
}

export interface EtiquetasQueVetam {
  internas: readonly string[];
  daEquipe: readonly string[];
}

const WITHOUT_TAGS: EtiquetasQueVetam = { internas: [], daEquipe: [] };

export function motivoDoVetoDoContato(
  contact: ContatoDaProspeccao,
  tagsLocal: EtiquetasQueVetam = WITHOUT_TAGS,
): string | null {
  if (contact.is_blocked) return "Contact blocked.";
  if (contact.is_anonymized) return "Contact anonymized (LGPD).";
  if (contact.is_personal) return "Contact marked as personal.";
  if (contact.ai_opt_out) return "Contact marked as always human support.";
  if (contact.force_human) return "Contact handed to human support.";
  if (ehContatoInterno(contact.tags, tagsLocal.internas))
    return "Internal contact (marked by tag).";
  if (ehContatoDaEquipe(contact.tags, tagsLocal.daEquipe))
    return "Team contact (marked by tag).";
  if (recusaRegistrada(contact.consent)) return "The contact opted out of marketing messages.";
  if (!isLegalBasisValid(deriveLgpdFromContact(contact, true).legalBasis))
    return "No legal basis (LGPD) recorded for reaching out to this contact.";
  return null;
}

export function contactMayBeProspected(
  contact: ContatoDaProspeccao,
  tagsLocal2: EtiquetasQueVetam = WITHOUT_TAGS,
) {
  return motivoDoVetoDoContato(contact, tagsLocal2) === null;
}

function tagsOfOrganization(settings: unknown): EtiquetasQueVetam {
  return { internas: tagsInternasDaOrg(settings), daEquipe: tagsDaEquipeDaOrg(settings) };
}

const COLUMNS_OF_CONTACT = "is_blocked,force_human,is_anonymized,source,consent,is_personal,ai_opt_out,tags";

function readOrganization(db: SupabaseClient, organizationId: string) {
  return db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
}
export async function vetoDoContatoAntesDaVaga(
  db: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<string | null> {
  const [contact, organization] = await Promise.all([
    db
      .from("contacts")
      .select(COLUMNS_OF_CONTACT)
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle(),
    readOrganization(db, organizationId),
  ]);
  if (contact.error || organization.error || !contact.data) return null;
  return motivoDoVetoDoContato(
    contact.data as ContatoDaProspeccao,
    tagsOfOrganization(organization.data?.settings),
  );
}

/** Rechecked after model generation and immediately before the provider effect. */
export async function assertProspectingDelivery(db: SupabaseClient, ctx: ProspectingDelivery) {
  const { data: candidate, error } = await db
    .from("prospecting_candidates")
    .select("campaign_id,contact_id,status,conversation_id")
    .eq("organization_id", ctx.organizationId)
    .eq("id", ctx.candidateId)
    .maybeSingle();
  if (
    error ||
    !candidate ||
    candidate.status !== "sending" ||
    candidate.conversation_id !== ctx.conversationId
  )
    throw new ProspectingError("Outreach canceled or unavailable.", 409, "candidato");
  const [campaign, contact, conversation, organizationLocal] = await Promise.all([
    db
      .from("prospecting_campaigns")
      .select("status")
      .eq("organization_id", ctx.organizationId)
      .eq("id", candidate.campaign_id)
      .maybeSingle(),
    db
      .from("contacts")
      .select(COLUMNS_OF_CONTACT)
      .eq("organization_id", ctx.organizationId)
      .eq("id", candidate.contact_id)
      .maybeSingle(),
    db
      .from("conversations")
      .select("status,last_inbound_at,last_outbound_at,assigned_to_user_id,bot_silenced_until")
      .eq("organization_id", ctx.organizationId)
      .eq("id", ctx.conversationId)
      .eq("contact_id", candidate.contact_id)
      .maybeSingle(),
    readOrganization(db, ctx.organizationId),
  ]);
  if (
    campaign.error ||
    contact.error ||
    conversation.error ||
    organizationLocal.error ||
    campaign.data?.status !== "running" ||
    !contact.data ||
    !conversation.data
  )
    throw new ProspectingError("Campaign paused or data unavailable.", 409);
  const veto = motivoDoVetoDoContato(
    contact.data as ContatoDaProspeccao,
    tagsOfOrganization(organizationLocal.data?.settings),
  );
  if (veto) throw new ProspectingError(veto, 409, "candidato");
  const c = conversation.data;
  if (
    c.last_inbound_at ||
    c.last_outbound_at ||
    c.assigned_to_user_id ||
    ["closed", "resolved", "archived", "claimed"].includes(c.status) ||
    c.bot_silenced_until === "infinity" ||
    (c.bot_silenced_until && Date.parse(c.bot_silenced_until) > Date.now())
  )
    throw new ProspectingError(
      "Contact already served, taken over by a human or without authorization for this outreach.",
      409,
    );
}

export interface ProspectingContinuation {
  organizationId: string;
  candidateId: string;
  conversationId: string;
}
export async function assertProspectingContinuation(
  db: SupabaseClient,
  ctx: ProspectingContinuation,
) {
  const { data: candidate, error } = await db
    .from("prospecting_candidates")
    .select("contact_id,status,conversation_id")
    .eq("organization_id", ctx.organizationId)
    .eq("id", ctx.candidateId)
    .maybeSingle();
  if (
    error ||
    !candidate ||
    candidate.status !== "sending" ||
    candidate.conversation_id !== ctx.conversationId
  )
    throw new ProspectingError("Outreach canceled or unavailable.", 409, "candidato");
  const [contact, conversation, organizationLocal2] = await Promise.all([
    db
      .from("contacts")
      .select(COLUMNS_OF_CONTACT)
      .eq("organization_id", ctx.organizationId)
      .eq("id", candidate.contact_id)
      .maybeSingle(),
    db
      .from("conversations")
      .select("status,last_inbound_at,assigned_to_user_id,bot_silenced_until")
      .eq("organization_id", ctx.organizationId)
      .eq("id", ctx.conversationId)
      .eq("contact_id", candidate.contact_id)
      .maybeSingle(),
    readOrganization(db, ctx.organizationId),
  ]);
  if (
    contact.error ||
    conversation.error ||
    organizationLocal2.error ||
    !contact.data ||
    !conversation.data
  )
    throw new ProspectingError(
      "Contact unavailable to continue the outreach.",
      409,
      "candidato",
    );
  const c = conversation.data;
  if (
    c.last_inbound_at ||
    c.assigned_to_user_id ||
    ["closed", "resolved", "archived", "claimed"].includes(c.status) ||
    c.bot_silenced_until === "infinity" ||
    (c.bot_silenced_until && Date.parse(c.bot_silenced_until) > Date.now())
  )
    throw new ProspectingError(
      "The person replied or the conversation was taken over; the outreach stopped here.",
      409,
      "candidato",
    );
  const veto = motivoDoVetoDoContato(
    contact.data as ContatoDaProspeccao,
    tagsOfOrganization(organizationLocal2.data?.settings),
  );
  if (veto) throw new ProspectingError(veto, 409, "candidato");
}
