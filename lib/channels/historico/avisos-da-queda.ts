import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CORPO_DO_CLIENTE_SEM_RESPOSTA_NA_QUEDA,
  TITULO_DO_CLIENTE_SEM_RESPOSTA_NA_QUEDA,
  copyDoResumoDaRecuperacao,
  type MotivoDoResumoDaRecuperacao,
} from "@/lib/ai/agent-inbox-copy";
import { logger } from "@/lib/logger";
import { tagDeIdioma } from "@/lib/i18n/datas";
import type { Idioma } from "@/lib/i18n/idiomas";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

export type MotivoDoResumo = MotivoDoResumoDaRecuperacao;

const KIND_SUMMARY = "recuperacao_da_queda" as const;
const KIND_CUSTOMER = "cliente_sem_resposta_na_queda" as const;

const LANGUAGE_OF_NOTICE: Idioma = "en";

const BATCH_MAXIMUM = 100;
const PAGES_MAXIMUM = 5;

function formatMoment(iso: string): string {
  return new Intl.DateTimeFormat(tagDeIdioma(LANGUAGE_OF_NOTICE), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: FUSO_PADRAO,
  }).format(new Date(iso));
}

export async function avisarResumoDaRecuperacao(
  admin: SupabaseClient,
  args: {
    organizationId: string;
    channelSessionId: string;
    motivo: MotivoDoResumoDaRecuperacao;
    mensagens?: number;
    conversas?: number;
    desde?: string;
    ate?: string;
    erro?: string;
  },
): Promise<void> {
  try {
    if (args.motivo === "concluida" && !((args.mensagens ?? 0) > 0)) return;

    const { title, body } = copyDoResumoDaRecuperacao(args.motivo, {
      mensagens: args.mensagens,
      conversas: args.conversas,
      desde: args.desde ? formatMoment(args.desde) : undefined,
      ate: args.ate ? formatMoment(args.ate) : undefined,
      erro: args.erro,
    });

    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: args.organizationId,
      kind: KIND_SUMMARY,
      severity: "warn",
      title,
      body,
      ref_kind: "channel_session",
      ref_id: args.channelSessionId,
      status: "open",
    });
    if (!error) return;

    if (error.code !== "23505") {
      logger.warn("[recuperacao-da-queda] gravação do resumo falhou", {
        detail: error.message,
        channel_session_id: args.channelSessionId,
      });
      return;
    }

    const { error: errorOfUpdate } = await admin
      .from("agent_inbox_items")
      .update({ title, body })
      .eq("organization_id", args.organizationId)
      .eq("kind", KIND_SUMMARY)
      .eq("ref_id", args.channelSessionId)
      .eq("status", "open");
    if (errorOfUpdate) {
      logger.warn("[recuperacao-da-queda] atualização do resumo falhou", {
        detail: errorOfUpdate.message,
        channel_session_id: args.channelSessionId,
      });
    }
  } catch (err) {
    logger.warn("[recuperacao-da-queda] resumo interrompido", {
      channel_session_id: args.channelSessionId,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function fecharResumoDaRecuperacao(
  admin: SupabaseClient,
  args: { organizationId: string; channelSessionId: string },
): Promise<void> {
  try {
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: new Date().toISOString() })
      .eq("organization_id", args.organizationId)
      .eq("kind", KIND_SUMMARY)
      .eq("ref_id", args.channelSessionId)
      .eq("status", "open");
    if (error) {
      logger.warn("[recuperacao-da-queda] fechamento do resumo falhou", {
        detail: error.message,
        channel_session_id: args.channelSessionId,
      });
    }
  } catch (err) {
    logger.warn("[recuperacao-da-queda] fechamento do resumo interrompido", {
      channel_session_id: args.channelSessionId,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function avisarClienteSemResposta(
  admin: SupabaseClient,
  args: { organizationId: string; conversationId: string; contactId: string },
): Promise<void> {
  try {
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: args.organizationId,
      kind: KIND_CUSTOMER,
      severity: "warn",
      title: TITULO_DO_CLIENTE_SEM_RESPOSTA_NA_QUEDA,
      body: CORPO_DO_CLIENTE_SEM_RESPOSTA_NA_QUEDA,
      ref_kind: "conversation",
      ref_id: args.conversationId,
      status: "open",
    });
    if (error && error.code !== "23505") {
      logger.warn("[recuperacao-da-queda] gravação aviso de cliente falhou", {
        detail: error.message,
        conversation_id: args.conversationId,
        contact_id: args.contactId,
      });
    }
  } catch (err) {
    logger.warn("[recuperacao-da-queda] aviso de cliente interrompido", {
      conversation_id: args.conversationId,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function fecharAvisosDeClienteRespondido(
  admin: SupabaseClient,
  organizationId: string,
): Promise<number> {
  try {
    const openItems: { id: string; ref_id: string | null; created_at: string }[] = [];
    for (let page = 0; page < PAGES_MAXIMUM; page++) {
      const start = page * BATCH_MAXIMUM;
      const { data, error } = await admin
        .from("agent_inbox_items")
        .select("id, ref_id, created_at")
        .eq("organization_id", organizationId)
        .eq("kind", KIND_CUSTOMER)
        .eq("status", "open")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(start, start + BATCH_MAXIMUM - 1);
      if (error) {
        logger.warn("[recuperacao-da-queda] leitura dos avisos de cliente falhou", {
          detail: error.message,
        });
        if (openItems.length === 0) return 0;
        break;
      }
      const piece = (data ?? []) as { id: string; ref_id: string | null; created_at: string }[];
      openItems.push(...piece);
      if (piece.length === 0) break;
    }

    const batch = (openItems ?? []) as { id: string; ref_id: string | null; created_at: string }[];

    const answeredItems = await Promise.all(
      batch.map(async (notice) => {
        if (!notice.ref_id) return false;
        const { data, error: errorOfRead } = await admin
          .from("messages")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("conversation_id", notice.ref_id)
          .eq("direction", "outbound")
          .gt("created_at", notice.created_at)
          .limit(1);
        if (errorOfRead) {
          logger.warn("[recuperacao-da-queda] leitura de saídas falhou", {
            detail: errorOfRead.message,
            conversation_id: notice.ref_id,
          });
          return false;
        }
        return (data ?? []).length > 0;
      }),
    );

    let closed = 0;
    await Promise.all(
      batch.map(async (noticeLocal, i) => {
        if (!answeredItems[i]) return;
        const { data, error: errorOfClosing } = await admin
          .from("agent_inbox_items")
          .update({ status: "resolved", resolved_at: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", noticeLocal.id)
          .eq("status", "open")
          .select("id");
        if (errorOfClosing) {
          logger.warn("[recuperacao-da-queda] fechamento do aviso de cliente falhou", {
            detail: errorOfClosing.message,
            aviso_id: noticeLocal.id,
          });
          return;
        }
        if ((data ?? []).length > 0) closed += 1;
      }),
    );
    return closed;
  } catch (err) {
    logger.warn("[recuperacao-da-queda] fechamento dos avisos de cliente interrompido", {
      erro: err instanceof Error ? err.message : String(err),
    });
    return 0;
  }
}
