/** lib/channels/reacao.ts — A REAÇÃO NÃO É MENSAGEM (#2797, fatias 1 e 2). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export type DesfechoDaReacao =
  /** A linha nasceu ligada ao alvo. */
  | { status: "gravada"; messageId: string | null; conversationId: string }
  /** Era uma REMOÇÃO: a reação anterior do mesmo autor sobre o mesmo alvo saiu. */
  | { status: "removida"; conversationId: string }
  /** O alvo não está no CRM (ou o payload não trouxe id nenhum). Nada gravado. */
  | { status: "sem_alvo" }
  /** O `unique (organization_id, external_id)`: a mesma reação já entrou. */
  | { status: "duplicada" }
  /** O banco recusou a leitura ou a escrita — quem chama decide se tenta de novo. */
  | { status: "falha"; motivo: string; codigo: string | null };

/**
 * As três chaves que a linha da reação HERDA DO ALVO: o ponteiro e os dois
 * campos que a tabela exige (`conversation_id` e `contact_id` NOT NULL). …
 */
type AlvoLido = {
  id: string;
  conversation_id: string | null;
  contact_id: string | null;
};

export async function gravarReacaoDeMensagem(
  admin: SupabaseClient,
  args: {
    organizationId: string;
    channelSessionId: string;
    /** Id da PRÓPRIA reação — é a chave de idempotência, não a do alvo. */
    externalId: string;
    /** Id da mensagem reagida, como o canal o entrega (pode vir composto). */
    alvoExternalId: string;
    /**
     * As formas em que o `external_id` do ALVO pode estar gravado. O WAHA é
     * assimétrico (o envio grava a cauda, o webhook traz o composto);
     */
    candidatosDoAlvo: string[];
    /**
     * `_<cauda>` — o LIKE de sufixo que alcança qualquer formato de chat. `null`
     * desliga a segunda tentativa (canal cujo id é canônico).
     */
    sufixoDoAlvo: string | null;
    /** Emoji; `null` ou vazio = o autor REMOVEU a reação. */
    emoji: string | null;
    /** Quem reagiu, na grafia do canal. Só a remoção o lê. */
    author: string;
    direction: "inbound" | "outbound";
    sentAt: string;
    /** `sent_via` da linha, quando o canal tem esse carimbo. `null` omite. */
    sentVia: string | null;
    /** Só para o log — `waha`, `meta`, … */
    canal: string;
  },
): Promise<DesfechoDaReacao> {
  // DUAS tentativas, nesta ordem, e nunca juntas: `.in(...)` e `.like(...)` na
  // MESMA query são ANDados pelo builder, e o eco do envio grava a CAUDA enquanto …
  const lerAlvo = async (): Promise<{
    data: AlvoLido | null;
    error: { message?: string } | null;
  }> => {
    const porFormas = await admin
      .from("messages")
      .select("id, conversation_id, contact_id, external_id")
      .eq("organization_id", args.organizationId)
      .in("external_id", args.candidatosDoAlvo)
      .limit(1)
      .maybeSingle();
    if (porFormas.error) return { data: null, error: porFormas.error };
    if (porFormas.data) return { data: porFormas.data as AlvoLido, error: null };
    if (!args.sufixoDoAlvo) return { data: null, error: null };
    const porSufixo = await admin
      .from("messages")
      .select("id, conversation_id, contact_id, external_id")
      .eq("organization_id", args.organizationId)
      .like("external_id", `%\\${args.sufixoDoAlvo}`)
      .limit(1)
      .maybeSingle();
    if (porSufixo.error) return { data: null, error: porSufixo.error };
    return { data: (porSufixo.data as AlvoLido) ?? null, error: null };
  };

  let alvo: AlvoLido | null = null;
  try {
    const { data, error } = await lerAlvo();
    if (error) return { status: "falha", motivo: `alvo: ${error.message ?? ""}`.trim(), codigo: (error as { code?: string }).code ?? null };
    alvo = data ?? null;
  } catch (err) {
    return { status: "falha", motivo: `alvo: ${err instanceof Error ? err.message : "erro"}`, codigo: null };
  }

  if (!alvo) {
    // Descarte VISÍVEL: sem alvo não há o que ligar, e a linha órfã é o defeito
    // medido.
    logger.warn(`[${args.canal}] reação sem alvo no CRM — descartada`, {
      organization_id: args.organizationId,
      external_id: args.externalId,
      alvo: args.alvoExternalId,
    });
    return { status: "sem_alvo" };
  }

  // ── A REMOÇÃO ─────────────────────────────────────────────────────────────
  if (!args.emoji) {
    // O WhatsApp guarda UMA reação por autor por mensagem: o "trocar o 👍 por
    // 😐" chega como dois eventos (remoção + reação nova), e apagar a anterior …
    try {
      const { error } = await admin
        .from("messages")
        .delete()
        .eq("organization_id", args.organizationId)
        .eq("type", "reaction")
        .eq("reply_to_message_id", alvo.id)
        // Caminho jsonb: o autor mora em `metadata.reaction.author`. Linha sem
        // a chave vira NULL no `->>` e não casa — que é o comportamento certo.
        .eq("metadata->reaction->>author", args.author);
      if (error) return { status: "falha", motivo: `remocao: ${error.message ?? ""}`.trim(), codigo: error.code ?? null };
    } catch (err) {
      return { status: "falha", motivo: `remocao: ${err instanceof Error ? err.message : "erro"}`, codigo: null };
    }
    return { status: "removida", conversationId: alvo.conversation_id ?? "" };
  }

  // ── A LINHA ───────────────────────────────────────────────────────────────
  try {
    const { data, error } = await admin
      .from("messages")
      .insert({
        organization_id: args.organizationId,
        conversation_id: alvo.conversation_id,
        // NOT NULL na tabela, e sai do ALVO: a reação pertence à conversa que a
        // mensagem reagida já nasceu, então não há resolução de contato aqui.
        contact_id: alvo.contact_id,
        channel_session_id: args.channelSessionId,
        external_id: args.externalId,
        type: "reaction",
        direction: args.direction,
        status: args.direction === "inbound" ? "delivered" : "sent",
        // Sem corpo de propósito: o que a tela desenha é o emoji de
        // `metadata.reaction` sobre o BALÃO ALVO, e copiar o emoji para o …
        body: null,
        sent_at: args.sentAt,
        ...(args.sentVia ? { sent_via: args.sentVia } : {}),
        reply_to_message_id: alvo.id,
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
    // 23505 = a mesma reação já entrou (reentrega do provedor). Não é erro.
    if (error) {
      if (error.code === "23505") return { status: "duplicada" };
      return { status: "falha", motivo: `mensagem: ${error.message ?? ""}`.trim(), codigo: error.code ?? null };
    }
    const messageId = (data as { id?: string } | null)?.id ?? null;
    return { status: "gravada", messageId, conversationId: alvo.conversation_id ?? "" };
  } catch (err) {
    return { status: "falha", motivo: `mensagem: ${err instanceof Error ? err.message : "erro"}`, codigo: null };
  }
}
