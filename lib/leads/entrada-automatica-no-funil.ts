
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { entradaAutomaticaNoFunilDeclarada } from "@/lib/schemas/settings";

import { ensureConversationLead, type NoLeadReason } from "./nascimento-do-lead";

export const AUTOMATIC_ENTRY_SOURCE = {
  rotulo: "Inbox",
  source: "inbox_entrada_automatica",
  motivo: "a new conversation entered the pipeline automatically",
} as const;


export type NoDealReason = "nao_configurado" | NoLeadReason;

export type PipelineEntry =
  | { criado: true; leadId: string; pipelineId: string; stageId: string }

  | { criado: false; motivo: NoDealReason; detalhe?: string; leadId?: string };

export interface NewConversation {
  organizationId: string;
  contactId: string;
  conversationId: string;
  nomeDoContato?: string | null;
}

export async function openDealForNewConversation(
  db: SupabaseClient,
  conversation: NewConversation,
): Promise<PipelineEntry> {
  const { organizationId, contactId, conversationId } = conversation;

  const { data: org, error: errorOfOrg } = await db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();

  if (errorOfOrg) {
    logger.warn("[entrada-automatica] leitura das configurações falhou", {
      organizationId,
      error: errorOfOrg.message,
    });
    return { criado: false, motivo: "erro", detalhe: errorOfOrg.message.slice(0, 120) };
  }

  const declared = entradaAutomaticaNoFunilDeclarada(
    (org as { settings?: unknown } | null)?.settings,
  );
  if (!declared.ativa) return { criado: false, motivo: "nao_configurado" };

  try {
    return await ensureConversationLead(db, {
      organizationId,
      contactId,
      conversationId,
      nomeDoContato: conversation.nomeDoContato ?? null,
      origem: AUTOMATIC_ENTRY_SOURCE,
    });
  } catch (error) {
    logger.error("[entrada-automatica] a entrada no funil estourou", {
      organizationId,
      contactId,
      conversationId,
      motivo: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
    });
    return { criado: false, motivo: "erro" };
  }
}
