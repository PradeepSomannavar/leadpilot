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
/** O que a guarda lê do contato. As três últimas marcas faltavam até o PR desta régua. */
export interface ContatoDaProspeccao {
  is_blocked?: boolean;
  force_human?: boolean;
  is_anonymized: boolean;
  source: string | null;
  consent: Record<string, unknown> | null;
  /** Ficha "Pessoal": a casa não envia nada a ela, nem pelo encontro (`readStopFlags`). */
  is_personal?: boolean;
  /** "Sempre atendimento humano" (issue 2379): a marca PERMANENTE que nenhuma origem reabre. */
  ai_opt_out?: boolean;
  tags?: readonly string[] | null;
}

/** As listas de etiqueta da organização que vetam a abordagem fria. */
export interface EtiquetasQueVetam {
  internas: readonly string[];
  daEquipe: readonly string[];
}

const SEM_ETIQUETAS: EtiquetasQueVetam = { internas: [], daEquipe: [] };

/** POR QUE este contato não pode receber a abordagem fria — ou `null`, se pode. */
export function motivoDoVetoDoContato(
  contact: ContatoDaProspeccao,
  etiquetas: EtiquetasQueVetam = SEM_ETIQUETAS,
): string | null {
  if (contact.is_blocked) return "Contact blocked.";
  if (contact.is_anonymized) return "Contact anonymized (LGPD).";
  // As duas frases são as que a casa já usa para a mesma marca: a do 403 do
  // handler de mensagens (`_handler.ts`) e a da tela da conversa.
  if (contact.is_personal) return "Contact marked as personal.";
  if (contact.ai_opt_out) return "Contact marked as always human support.";
  if (contact.force_human) return "Contact handed to human support.";
  if (ehContatoInterno(contact.tags, etiquetas.internas))
    return "Internal contact (marked by tag).";
  if (ehContatoDaEquipe(contact.tags, etiquetas.daEquipe))
    return "Team contact (marked by tag).";
  // Nos dois formatos, `declined_at` da captação e `granted: false` da ficha.
  if (recusaRegistrada(contact.consent)) return "The contact opted out of marketing messages.";
  if (!isLegalBasisValid(deriveLgpdFromContact(contact, true).legalBasis))
    return "No legal basis (LGPD) recorded for reaching out to this contact.";
  return null;
}

export function contactMayBeProspected(
  contact: ContatoDaProspeccao,
  etiquetas: EtiquetasQueVetam = SEM_ETIQUETAS,
) {
  return motivoDoVetoDoContato(contact, etiquetas) === null;
}

/** As duas listas, lidas da linha da organização; linha ausente: ninguém casa. */
function etiquetasDaOrganizacao(settings: unknown): EtiquetasQueVetam {
  return { internas: tagsInternasDaOrg(settings), daEquipe: tagsDaEquipeDaOrg(settings) };
}

const COLUNAS_DO_CONTATO = "is_blocked,force_human,is_anonymized,source,consent,is_personal,ai_opt_out,tags";

/** A leitura da organização que a guarda precisa: só as listas de etiqueta. */
function lerOrganizacao(db: SupabaseClient, organizationId: string) {
  return db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
}
/** A conferência das marcas do contato ANTES de o worker reservar a vaga do número. */
export async function vetoDoContatoAntesDaVaga(
  db: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<string | null> {
  const [contact, organizacao] = await Promise.all([
    db
      .from("contacts")
      .select(COLUNAS_DO_CONTATO)
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle(),
    lerOrganizacao(db, organizationId),
  ]);
  if (contact.error || organizacao.error || !contact.data) return null;
  return motivoDoVetoDoContato(
    contact.data as ContatoDaProspeccao,
    etiquetasDaOrganizacao(organizacao.data?.settings),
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
    // DO CANDIDATO: esta abordagem específica foi cancelada ou já não vale.
    throw new ProspectingError("Outreach canceled or unavailable.", 409, "candidato");
  const [campaign, contact, conversation, organizacao] = await Promise.all([
    db
      .from("prospecting_campaigns")
      .select("status")
      .eq("organization_id", ctx.organizationId)
      .eq("id", candidate.campaign_id)
      .maybeSingle(),
    db
      .from("contacts")
      .select(COLUNAS_DO_CONTATO)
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
    lerOrganizacao(db, ctx.organizationId),
  ]);
  if (
    campaign.error ||
    contact.error ||
    conversation.error ||
    organizacao.error ||
    campaign.data?.status !== "running" ||
    !contact.data ||
    !conversation.data
  )
    throw new ProspectingError("Campaign paused or data unavailable.", 409);
  // O VETO DO CONTATO é dele, não da campanha: ficha pessoal, sempre humano,
  // etiqueta interna, bloqueio, recusa ou base legal valem para ESTA pessoa, e …
  const veto = motivoDoVetoDoContato(
    contact.data as ContatoDaProspeccao,
    etiquetasDaOrganizacao(organizacao.data?.settings),
  );
  if (veto) throw new ProspectingError(veto, 409, "candidato");
  const c = conversation.data;
  // A CONVERSA QUE DEIXOU DE SER FRIA fica como estava, com escopo `campanha`:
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
/** A conferência LEVE das bolhas SEGUINTES da MESMA abordagem. */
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
    // DO CANDIDATO: esta abordagem específica foi cancelada ou já não vale.
    throw new ProspectingError("Outreach canceled or unavailable.", 409, "candidato");
  const [contact, conversation, organizacao] = await Promise.all([
    db
      .from("contacts")
      .select(COLUNAS_DO_CONTATO)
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
    lerOrganizacao(db, ctx.organizationId),
  ]);
  if (
    contact.error ||
    conversation.error ||
    organizacao.error ||
    !contact.data ||
    !conversation.data
  )
    // DO CANDIDATO: a guarda cheia já passou por este mesmo candidato instantes
    // antes da primeira bolha, então o que sobra aqui é a linha dele.
    throw new ProspectingError(
      "Contact unavailable to continue the outreach.",
      409,
      "candidato",
    );
  const c = conversation.data;
  // Aqui a conversa vem ANTES do contato: quem responde "PARAR" no meio fica
  // bloqueado E com resposta, e o motivo certo é o de sempre, "a pessoa …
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
    etiquetasDaOrganizacao(organizacao.data?.settings),
  );
  if (veto) throw new ProspectingError(veto, 409, "candidato");
}
