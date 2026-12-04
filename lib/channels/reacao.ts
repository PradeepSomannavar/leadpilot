import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export type DesfechoDaReacao =
  | { status: "gravada"; messageId: string | null; conversationId: string }
  | { status: "removida"; conversationId: string }
  | { status: "sem_alvo" }
  | { status: "duplicada" }
  | { status: "falha"; motivo: string; codigo: string | null };

type TargetRead = {
  id: string;
  conversation_id: string | null;
  contact_id: string | null;
};

export async function gravarReacaoDeMensagem(
  admin: SupabaseClient,
  args: {
    organizationId: string;
    channelSessionId: string;
    externalId: string;
    alvoExternalId: string;
    candidatosDoAlvo: string[];
    sufixoDoAlvo: string | null;
    emoji: string | null;
    author: string;
    direction: "inbound" | "outbound";
    sentAt: string;
    sentVia: string | null;
    canal: string;
  },
): Promise<DesfechoDaReacao> {
  const readTarget = async (): Promise<{
    data: TargetRead | null;
    error: { message?: string } | null;
  }> => {
    const byShapes = await admin
      .from("messages")
      .select("id, conversation_id, contact_id, external_id")
      .eq("organization_id", args.organizationId)
      .in("external_id", args.candidatosDoAlvo)
      .limit(1)
      .maybeSingle();
    if (byShapes.error) return { data: null, error: byShapes.error };
    if (byShapes.data) return { data: byShapes.data as TargetRead, error: null };
    if (!args.sufixoDoAlvo) return { data: null, error: null };
    const bySuffix = await admin
      .from("messages")
      .select("id, conversation_id, contact_id, external_id")
      .eq("organization_id", args.organizationId)
      .like("external_id", `%\\${args.sufixoDoAlvo}`)
      .limit(1)
      .maybeSingle();
    if (bySuffix.error) return { data: null, error: bySuffix.error };
    return { data: (bySuffix.data as TargetRead) ?? null, error: null };
  };

  let target: TargetRead | null = null;
  try {
    const { data, error } = await readTarget();
    if (error) return { status: "falha", motivo: `alvo: ${error.message ?? ""}`.trim(), codigo: (error as { code?: string }).code ?? null };
    target = data ?? null;
  } catch (err) {
    return { status: "falha", motivo: `alvo: ${err instanceof Error ? err.message : "erro"}`, codigo: null };
  }

  if (!target) {
    logger.warn(`[${args.canal}] reação sem alvo no CRM — descartada`, {
      organization_id: args.organizationId,
      external_id: args.externalId,
      alvo: args.alvoExternalId,
    });
    return { status: "sem_alvo" };
  }

  if (!args.emoji) {
    try {
      const { error } = await admin
        .from("messages")
        .delete()
        .eq("organization_id", args.organizationId)
        .eq("type", "reaction")
        .eq("reply_to_message_id", target.id)
        .eq("metadata->reaction->>author", args.author);
      if (error) return { status: "falha", motivo: `remocao: ${error.message ?? ""}`.trim(), codigo: error.code ?? null };
    } catch (err) {
      return { status: "falha", motivo: `remocao: ${err instanceof Error ? err.message : "erro"}`, codigo: null };
    }
    return { status: "removida", conversationId: target.conversation_id ?? "" };
  }

  try {
    const { data, error } = await admin
      .from("messages")
      .insert({
        organization_id: args.organizationId,
        conversation_id: target.conversation_id,
        contact_id: target.contact_id,
        channel_session_id: args.channelSessionId,
        external_id: args.externalId,
        type: "reaction",
        direction: args.direction,
        status: args.direction === "inbound" ? "delivered" : "sent",
        body: null,
        sent_at: args.sentAt,
        ...(args.sentVia ? { sent_via: args.sentVia } : {}),
        reply_to_message_id: target.id,
        metadata: {
          reaction: {
            emoji: args.emoji,
            target_external_id: args.alvoExternalId,
            author: args.author,
          },
        },
      })
      .select("id")
      .maybeSingle();
    if (error) {
      if (error.code === "23505") return { status: "duplicada" };
      return { status: "falha", motivo: `mensagem: ${error.message ?? ""}`.trim(), codigo: error.code ?? null };
    }
    const messageId = (data as { id?: string } | null)?.id ?? null;
    return { status: "gravada", messageId, conversationId: target.conversation_id ?? "" };
  } catch (err) {
    return { status: "falha", motivo: `mensagem: ${err instanceof Error ? err.message : "erro"}`, codigo: null };
  }
}
