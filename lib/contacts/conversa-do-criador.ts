/** A CONVERSA DO CADASTRO NASCE DE QUEM CADASTROU (#3479). */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { somenteOProprio, type VisibilityMode } from "@/lib/auth/types";
import { assumirConversaComEfeitos } from "@/lib/inbox/assumir-conversa";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

/** Quem deve nascer dono da conversa do cadastro — `null` = ninguém, como antes. */
export function donoDaConversaDoCadastro(ator: Actor, modo: unknown): string | null {
  if (ator.type !== "user") return null;
  if (ator.role !== "agent") return null;
  if (!somenteOProprio(modo)) return null;
  return ator.id;
}

/**
 * Dá a conversa recém-aberta ao Atendente que cadastrou o contato — SE a
 * decisão mandar e SE ela ainda estiver livre.
 */
export async function atribuirConversaDoCadastroAoCriador(
  supabase: SupabaseClient,
  p: {
    organizationId: string;
    conversationId: string;
    actor: Actor;
    requestId: string;
  },
): Promise<boolean> {
  // A decisão que não precisa do banco vem PRIMEIRO: token e gestor custam
  // zero leitura, e é o que mantém o caminho de escrita por API intacto.
  if (p.actor.type !== "user" || p.actor.role !== "agent") return false;

  const modo = await modoDeVisibilidade(p.organizationId, p.requestId);
  const ator = p.actor;
  if (!donoDaConversaDoCadastro(ator, modo)) return false;

  try {
    const { conversation, error } = await assumirConversaComEfeitos(supabase, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      actor: ator,
      requestId: p.requestId,
    });
    if (error) throw error;
    // Zero linhas = já tinha dono. É o caminho normal de quem cadastra um
    // contato que o rodízio já distribuiu (ou de uma segunda aba):
    return conversation !== null;
  } catch (erro) {
    logger.warn("contato criado: a conversa não nasceu do criador (o contato já está gravado)", {
      organization_id: p.organizationId,
      conversation_id: p.conversationId,
      request_id: p.requestId,
      detail: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}

/** `organizations.settings.visibility_mode` da organização do CONTEXTO. */
async function modoDeVisibilidade(
  organizationId: string,
  requestId: string,
): Promise<VisibilityMode | undefined> {
  try {
    const { data, error } = await createAdminClient()
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) throw error;
    return (data?.settings as { visibility_mode?: VisibilityMode } | null)?.visibility_mode;
  } catch (erro) {
    logger.error("contato criado: leitura do modo de visibilidade falhou; a conversa segue sem dono", {
      organization_id: organizationId,
      request_id: requestId,
      detail: erro instanceof Error ? erro.message : String(erro),
    });
    return undefined;
  }
}
