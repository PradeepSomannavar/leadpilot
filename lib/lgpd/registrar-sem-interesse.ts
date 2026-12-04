
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/api/handlers/types";
import { encerrarFollowupsDaProspeccao } from "@/lib/followup/encerrar-pela-recusa";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { logger } from "@/lib/logger";
import {
  consentComSemInteresse,
  consentSemASemInteresse,
  ehRecusaSemInteresse,
  MOTIVO_SEM_INTERESSE,
  motivoDePerdaSemInteresse,
  type OrigemDoSemInteresse,
} from "@/lib/lgpd/sem-interesse";

export interface PedidoDeSemInteresse {
  organizationId: string;
  contactId: string;
  origem: OrigemDoSemInteresse;
  actor: Actor;
  requestId: string;

  conversationId?: string;

  campanhaId?: string;
}


export interface EfeitosDaRecusa {
  negociosFechados: number;
  followupsEncerrados: number;
}

export type ResultadoDoSemInteresse =
  | ({ gravado: true } & EfeitosDaRecusa)
  | ({ gravado: false; motivo: "ja_recusado" } & EfeitosDaRecusa)
  | { gravado: false; motivo: "nao_encontrado" | "anonimizado" | "erro" };

export type ResultadoDoDesfazer =
  | { desfeito: true }
  | { desfeito: false; motivo: "nao_encontrado" | "sem_recusa" | "erro" };

interface ContactRow {
  id: string;
  consent: unknown;
  is_anonymized: boolean | null;
  updated_at: string | null;
}


const ATTEMPTS_OF_RECORDING = 3;

async function readContact(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<ContactRow | null | "erro"> {
  const { data, error } = await admin
    .from("contacts")
    .select("id, consent, is_anonymized, updated_at")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  if (error) return "erro";
  return (data as ContactRow | null) ?? null;
}


async function saveConsent(
  admin: SupabaseClient,
  organizationId: string,
  contact: ContactRow,
  consent: Record<string, unknown>,
): Promise<"gravado" | "mudou" | { erro: string }> {
  let q = admin
    .from("contacts")
    .update({ consent })
    .eq("organization_id", organizationId)
    .eq("id", contact.id);
  if (contact.updated_at) q = q.eq("updated_at", contact.updated_at);
  const { data, error } = await q.select("id");
  if (error) return { erro: error.message };
  return (data ?? []).length > 0 ? "gravado" : "mudou";
}


export async function registrarSemInteresse(
  admin: SupabaseClient,
  request: PedidoDeSemInteresse,
): Promise<ResultadoDoSemInteresse> {
  for (let attempt = 1; attempt <= ATTEMPTS_OF_RECORDING; attempt += 1) {
    const contact = await readContact(admin, request.organizationId, request.contactId);
    if (contact === "erro") return { gravado: false, motivo: "erro" };
    if (!contact) return { gravado: false, motivo: "nao_encontrado" };
    if (contact.is_anonymized) return { gravado: false, motivo: "anonimizado" };

    const newValue = consentComSemInteresse(contact.consent, {
      agora: new Date().toISOString(),
      origem: request.origem,
    });
    if (!newValue) {


      if (!ehRecusaSemInteresse(contact.consent))
        return { gravado: false, motivo: "ja_recusado", negociosFechados: 0, followupsEncerrados: 0 };
      return { gravado: false, motivo: "ja_recusado", ...(await closeRefusalTargets(admin, request)) };
    }

    const recording = await saveConsent(admin, request.organizationId, contact, newValue);
    if (recording === "mudou") continue;
    if (recording !== "gravado") {

      logger.error("sem-interesse: recusa NAO gravada — o contato segue elegível a ofertas", {
        organization_id: request.organizationId,
        contact_id: request.contactId,
        origem: request.origem,
        detail: recording.erro.slice(0, 160),
      });
      return { gravado: false, motivo: "erro" };
    }

    await audit({
      action: "lgpd.consent_changed",
      actorUserId: request.actor.type === "user" ? request.actor.id : null,
      organizationId: request.organizationId,
      resourceType: "contact",
      resourceId: request.contactId,
      requestId: request.requestId,
      bypassedRls: true,

      metadata: {
        contact_id: request.contactId,
        finalidade: "marketing",
        consentimento: "recusado",
        motivo: MOTIVO_SEM_INTERESSE,
        origem: request.origem,
        ...(request.conversationId ? { conversation_id: request.conversationId } : {}),
        ...(request.campanhaId ? { prospecting_campaign_id: request.campanhaId } : {}),
      },
    });

    return { gravado: true, ...(await closeRefusalTargets(admin, request)) };
  }
  logger.error("sem-interesse: recusa NAO gravada — o contato mudou a cada tentativa", {
    organization_id: request.organizationId,
    contact_id: request.contactId,
    origem: request.origem,
  });
  return { gravado: false, motivo: "erro" };
}


async function closeRefusalTargets(
  admin: SupabaseClient,
  request: PedidoDeSemInteresse,
): Promise<EfeitosDaRecusa> {
  const dealsClosed = await closeDealsOfProspecting(admin, request);
  const followupsClosed = await encerrarFollowupsDaProspeccao(admin, {
    organizationId: request.organizationId,
    contactId: request.contactId,
    ...(request.conversationId ? { conversationId: request.conversationId } : {}),
  });
  return { negociosFechados: dealsClosed, followupsEncerrados: followupsClosed };
}


export async function desfazerSemInteresse(
  admin: SupabaseClient,
  request: Omit<PedidoDeSemInteresse, "origem" | "conversationId" | "campanhaId">,
): Promise<ResultadoDoDesfazer> {
  let undone = false;
  for (let attempt = 1; attempt <= ATTEMPTS_OF_RECORDING && !undone; attempt += 1) {
    const contact = await readContact(admin, request.organizationId, request.contactId);
    if (contact === "erro") return { desfeito: false, motivo: "erro" };
    if (!contact) return { desfeito: false, motivo: "nao_encontrado" };

    const newValue = consentSemASemInteresse(contact.consent);
    if (!newValue) return { desfeito: false, motivo: "sem_recusa" };

    const recording = await saveConsent(admin, request.organizationId, contact, newValue);
    if (recording === "gravado") undone = true;
    else if (recording !== "mudou") return { desfeito: false, motivo: "erro" };
  }
  if (!undone) return { desfeito: false, motivo: "erro" };

  await audit({
    action: "lgpd.consent_changed",
    actorUserId: request.actor.type === "user" ? request.actor.id : null,
    organizationId: request.organizationId,
    resourceType: "contact",
    resourceId: request.contactId,
    requestId: request.requestId,
    bypassedRls: true,
    metadata: {
      contact_id: request.contactId,
      finalidade: "marketing",
      consentimento: "recusa_desfeita",
      motivo: MOTIVO_SEM_INTERESSE,
      origem: "ficha",
    },
  });
  return { desfeito: true };
}


async function closeDealsOfProspecting(
  admin: SupabaseClient,
  request: PedidoDeSemInteresse,
): Promise<number> {
  try {
    const { data, error } = await admin
      .from("crm_leads")
      .select("id, pipeline_id")
      .eq("organization_id", request.organizationId)
      .eq("contact_id", request.contactId)
      .eq("source", "prospecting")
      .eq("status", "open");
    if (error) {
      logger.warn("sem-interesse: negócios da prospecção não lidos", {
        organization_id: request.organizationId,
        contact_id: request.contactId,
        detail: error.message.slice(0, 160),
      });
      return 0;
    }
    const leads = (data ?? []) as Array<{ id: string; pipeline_id: string }>;
    if (leads.length === 0) return 0;

    const pipelineIds = [...new Set(leads.map((l) => l.pipeline_id))];
    const { data: pipelines } = await admin
      .from("crm_pipelines")
      .select("id, settings")
      .eq("organization_id", request.organizationId)
      .in("id", pipelineIds);
    const settingsByPipeline = new Map(
      ((pipelines ?? []) as Array<{ id: string; settings: unknown }>).map((f) => [f.id, f.settings]),
    );

    let closed = 0;
    for (const lead of leads) {
      try {
        await encerraDemanda(
          admin,
          { organization_id: request.organizationId, actor: request.actor, requestId: request.requestId },
          {
            leadId: lead.id,
            desfecho: "lost",
            motivo: motivoDePerdaSemInteresse(settingsByPipeline.get(lead.pipeline_id)),
            razaoNaTimeline: "The client said they are not interested",
            payloadNaTimeline: {
              motivo: MOTIVO_SEM_INTERESSE,
              origem: request.origem,
              ...(request.conversationId ? { conversation_id: request.conversationId } : {}),
            },
          },
        );
        closed += 1;
      } catch (err) {
        logger.warn("sem-interesse: negócio da prospecção não foi fechado", {
          organization_id: request.organizationId,
          contact_id: request.contactId,
          lead_id: lead.id,
          detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
        });
      }
    }
    return closed;
  } catch (err) {
    logger.warn("sem-interesse: fechamento dos negócios da prospecção falhou", {
      organization_id: request.organizationId,
      contact_id: request.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return 0;
  }
}
