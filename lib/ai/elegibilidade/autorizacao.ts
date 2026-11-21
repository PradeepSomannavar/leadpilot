/** ESCREVER a autorização de IA de um contato — num lugar só. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export type MotivoDeAutorizacao =
  | `respondi:${string}`
  | `campanha:${string}`
  | `automacao:${string}`
  | "retomada_manual";

/**
 * Carimba `contacts.ai_authorized_at = now()` + `ai_authorized_reason`.
 * Best-effort:
 */
export async function autorizarContatoParaIA(
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    contactId: string;
    reason: MotivoDeAutorizacao;
    apenasSeNaoAutorizado?: boolean;
  },
): Promise<{ ok: boolean; autorizou: boolean }> {
  try {
    // A marca PERMANENTE "sempre atendimento humano" (issue 2379) vale AQUI
    // também:
    let q = supabase
      .from("contacts")
      .update({
        ai_authorized_at: new Date().toISOString(),
        ai_authorized_reason: input.reason,
      })
      .eq("organization_id", input.organizationId)
      .eq("id", input.contactId)
      .eq("ai_opt_out", false);

    if (input.apenasSeNaoAutorizado) {
      q = q.is("ai_authorized_at", null);
    }

    const { data, error } = await q.select("id").maybeSingle();
    if (data == null && !error) {
      // Nenhuma linha casou: ou o contato não existe nesta org, ou a marca
      // permanente barrou.
      logger.info("[elegibilidade] autorização de IA não concedida", {
        organization_id: input.organizationId,
        contact_id: input.contactId,
        reason: input.reason,
      });
    }
    if (error) {
      logger.warn("[elegibilidade] autorização de IA não gravada", {
        organization_id: input.organizationId,
        contact_id: input.contactId,
        reason: input.reason,
        detail: error.message.slice(0, 160),
      });
      return { ok: false, autorizou: false };
    }
    return { ok: true, autorizou: data != null };
  } catch (err) {
    logger.warn("[elegibilidade] autorização de IA falhou", {
      organization_id: input.organizationId,
      contact_id: input.contactId,
      reason: input.reason,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return { ok: false, autorizou: false };
  }
}

/**
 * Limpa a autorização — a IA volta a NÃO responder (no gate 'allowlist') até
 * alguém re-autorizar. Best-effort pela mesma razão.
 */
export async function revogarAutorizacaoDeIA(
  supabase: SupabaseClient,
  input: { organizationId: string; contactId: string },
): Promise<void> {
  try {
    const { error } = await supabase
      .from("contacts")
      .update({ ai_authorized_at: null, ai_authorized_reason: null })
      .eq("organization_id", input.organizationId)
      .eq("id", input.contactId);
    if (error) {
      logger.warn("[elegibilidade] revogação de autorização de IA não gravada", {
        organization_id: input.organizationId,
        contact_id: input.contactId,
        detail: error.message.slice(0, 160),
      });
    }
  } catch (err) {
    logger.warn("[elegibilidade] revogação de autorização de IA falhou", {
      organization_id: input.organizationId,
      contact_id: input.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}
