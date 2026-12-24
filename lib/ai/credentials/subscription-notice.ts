
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  evaluateSubscriptionNotice,
  SUBSCRIPTION_DISCONNECTED_KIND,
  type OpenSubscriptionItem,
  type SubscriptionStatus,
} from "./subscription-disconnected";
import { inboxKindToDb } from "@/lib/ai/inbox-kind-db";
import { logger } from "@/lib/logger";

export type SubscriptionNoticeOutcome =
  | "aberto"
  | "atualizado"
  | "resolvido"
  | "sem_mudanca"
  | "falhou";


export async function syncSubscriptionNotice(
  db: SupabaseClient,
  situation: SubscriptionStatus & { organizationId: string },
): Promise<SubscriptionNoticeOutcome> {
  const kind = inboxKindToDb(SUBSCRIPTION_DISCONNECTED_KIND);
  try {
    const { data: rawItem, error: itemError } = await db
      .from("agent_inbox_items")
      .select("id, body")
      .eq("organization_id", situation.organizationId)
      .eq("kind", kind)
      .eq("status", "open")
      .limit(1)
      .maybeSingle();
    if (itemError) {
      logger.warn("[assinatura] leitura do aviso aberto falhou", {
        detail: itemError.message,
        organization_id: situation.organizationId,
      });
      return "falhou";
    }
    const item = (rawItem ?? null) as OpenSubscriptionItem | null;

    const decision = evaluateSubscriptionNotice(
      { conectada: situation.conectada, recusa: situation.recusa },
      item,
    );
    if (decision.acao === "nada") return "sem_mudanca";

    if (decision.acao === "resolver") {
      const { data, error } = await db
        .from("agent_inbox_items")
        .update({ status: "resolved", body: decision.corpo })
        .eq("id", decision.item.id)
        // A trava: duas rodadas simultâneas não fecham o mesmo item duas vezes.
        .eq("status", "open")
        .select("id")
        .maybeSingle();
      if (error) {
        logger.warn("[assinatura] fechamento do aviso falhou", {
          detail: error.message,
          inbox_item_id: decision.item.id,
        });
        return "falhou";
      }
      return data !== null ? "resolvido" : "sem_mudanca";
    }

    if (decision.acao === "atualizar") {
      const { error } = await db
        .from("agent_inbox_items")
        .update({ title: decision.titulo, body: decision.corpo })
        .eq("id", decision.item.id)
        .eq("status", "open");
      if (error) {
        logger.warn("[assinatura] atualização do aviso falhou", {
          detail: error.message,
          organization_id: situation.organizationId,
        });
        return "falhou";
      }
      return "atualizado";
    }

    const { error } = await db.from("agent_inbox_items").insert({
      organization_id: situation.organizationId,
      kind,


      severity: "critical",
      status: "open",
      title: decision.titulo,
      body: decision.corpo,
      // Sem `ref_kind`/`ref_id` de propósito: o conserto não é uma linha do
      // banco, é reconectar a conta em IA › Credenciais — e é lá que o botão da
      // Central leva (`lib/ai/inbox-destination.ts`).
    });

    if (error?.code === "23505") return "sem_mudanca";
    if (error) {
      logger.warn("[assinatura] abertura do aviso falhou", {
        detail: error.message,
        organization_id: situation.organizationId,
      });
      return "falhou";
    }
    return "aberto";
  } catch (err) {
    logger.warn("[assinatura] sincronização do aviso interrompida", {
      organization_id: situation.organizationId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return "falhou";
  }
}


export function closeSubscriptionNotice(
  db: SupabaseClient,
  organizationId: string,
): Promise<SubscriptionNoticeOutcome> {
  return syncSubscriptionNotice(db, {
    organizationId,
    conectada: true,
    recusa: null,
  });
}
