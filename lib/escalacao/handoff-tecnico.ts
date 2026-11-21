/**
 * Handoff causado por DERIVAÇÃO AUSENTE (#2210) — a marca que separa falha de
 * infraestrutura de decisão humana, e a reação quando a causa passa.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { DERIVACAO_TERMINADA } from "@/lib/messaging/media/derivable";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";

/** Chave do objeto dentro de `conversations.metadata`. */
export const CHAVE_DO_HANDOFF_TECNICO = "handoff_tecnico";

/** `bot_silenced_until` do handoff formal — o mesmo valor do botão e da cron. */
const SILENCIO_FORMAL = "infinity";

/** Estados que ainda voltam ao automático (mesmo critério da cron de devolução). */
const STATUS_QUE_VOLTA_AO_AUTOMATICO: ReadonlySet<string> = new Set([
  "open",
  "pending",
  "claimed",
  "ai_handling",
]);

export interface MarcaDeHandoffTecnico {
  causa: "derivacao_ausente";
  message_id: string;
  /** O `last_handoff_reason` gravado junto com a marca — ver docstring. */
  motivo_gravado: string;
  marcado_em: string;
  resolvido_em?: string;
}

/** A marca é escrita só quando a derivação daquela mensagem ainda estava ABERTA. */
export interface MensagemComDerivacao {
  media_url: string | null;
  media_derived_status: string | null;
}

/** `ready`, `failed` e `skipped` são estados finais: não há o que esperar. */
export function derivacaoAindaEmAberto(mensagem: MensagemComDerivacao | null | undefined): boolean {
  if (!mensagem) return false;
  if (!mensagem.media_url) return false;
  return !DERIVACAO_TERMINADA.has(mensagem.media_derived_status ?? "");
}

/** #2210 — a mensagem que disparou o turno ainda tinha a derivação em aberto? */
export async function derivacaoPendenteDoGatilho(
  db: { query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> },
  tenantId: string,
  messageId: string | null | undefined,
): Promise<{ messageId: string } | null> {
  if (!messageId) return null;
  try {
    const { rows } = await db.query(
      `select media_url, media_derived_status
         from messages
        where id = $1 and organization_id = $2 and direction = 'inbound'`,
      [messageId, tenantId],
    );
    const mensagem = rows[0] as MensagemComDerivacao | undefined;
    if (!mensagem || !derivacaoAindaEmAberto(mensagem)) return null;
    return { messageId };
  } catch {
    return null;
  }
}

/**
 * O corpo que `corpoDaMensagem` (get-lead-context.ts) dá a uma mídia sem
 * legenda e sem derivado: só o marcador `[tipo]`.
 */
const SO_MARCADOR_DE_MIDIA = /^\[[a-z_]+\]$/;

/** #2210 — o MOTIVO do handoff pode ter sido outro que não a falta de texto? */
export function turnoSemPalavraDoCliente(pendentes: readonly string[] | undefined): boolean {
  if (!pendentes || pendentes.length === 0) return false;
  return pendentes.every((texto) => SO_MARCADOR_DE_MIDIA.test(texto.trim()));
}

/** `undefined`/`null`/objeto malformado → nenhuma marca (nunca devolve nada por acidente). */
export function lerMarcaDeHandoffTecnico(metadata: unknown): MarcaDeHandoffTecnico | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const marca = (metadata as Record<string, unknown>)[CHAVE_DO_HANDOFF_TECNICO];
  if (!marca || typeof marca !== "object" || Array.isArray(marca)) return null;
  const campos = marca as Record<string, unknown>;
  if (typeof campos.message_id !== "string" || typeof campos.motivo_gravado !== "string") return null;
  if (typeof campos.marcado_em !== "string") return null;
  if (typeof campos.resolvido_em === "string") return null;
  return {
    causa: "derivacao_ausente",
    message_id: campos.message_id,
    motivo_gravado: campos.motivo_gravado,
    marcado_em: campos.marcado_em,
  };
}

export interface ConversaEmHandoff {
  status: string | null;
  bot_silenced_until: string | null;
  last_handoff_reason: string | null;
  assigned_to_user_id: string | null;
  assignee_kind: string | null;
  metadata: unknown;
}

export type ReacaoAposDerivacao =
  | { acao: "nada"; porque: string }
  /** Devolve pela MESMA função do botão e reenfileira o turno — #2210 ponto 2. */
  | { acao: "devolver" }
  /** Humano já assumiu ou já respondeu (ou a devolução não saiu): o motivo tem de parar de mentir. */
  | {
      acao: "corrigir_motivo";
      motivo: string;
      porque: "humano_assumiu" | "humano_respondeu" | "devolucao_falhou";
    };

/**
 * O motivo que substitui o falso. É afirmativo: diz o que ACONTECEU, não o que
 * faltava — `last_handoff_reason` é o texto que a tela mostra a quem abre a …
 */
export function motivoResolvido(quando: Date): string {
  return (
    `the missing audio transcription arrived at ${quando.toISOString()} — the handoff reason (no text transcription available) no longer applies`
  );
}

/**
 * Todo o julgamento é puro e recebe o estado da conversa na mão — é o que
 * permite testar os três casos da issue sem tocar banco.
 */
export function decidirReacaoAposDerivacao(entrada: {
  conversa: ConversaEmHandoff;
  messageId: string;
  agora: Date;
  /**
   * Uma pessoa já RESPONDEU ao lead depois da marca — pelo inbox ou pelo
   * celular. Responder não atribui a conversa (o inbox só estende o
   */
  humanoRespondeuDepoisDaMarca?: boolean;
}): ReacaoAposDerivacao {
  const { conversa, messageId, agora } = entrada;
  const marca = lerMarcaDeHandoffTecnico(conversa.metadata);
  if (!marca) return { acao: "nada", porque: "sem_marca" };
  if (marca.message_id !== messageId) return { acao: "nada", porque: "outra_mensagem" };
  if (conversa.last_handoff_reason !== marca.motivo_gravado)
    return { acao: "nada", porque: "motivo_gravado_divergiu" };
  if (conversa.bot_silenced_until !== SILENCIO_FORMAL)
    return { acao: "nada", porque: "sem_handoff_formal" };
  if (conversa.status && !STATUS_QUE_VOLTA_AO_AUTOMATICO.has(conversa.status))
    return { acao: "nada", porque: "conversa_encerrada" };

  // Quem já assumiu fica com a conversa: só o motivo é corrigido.
  if (conversa.assigned_to_user_id || conversa.assignee_kind === "user")
    return { acao: "corrigir_motivo", motivo: motivoResolvido(agora), porque: "humano_assumiu" };

  // Quem já respondeu sem clicar em "Assumir" também está conversando: devolver
  // poria o agente a falar por cima dele, respondendo a um áudio velho.
  if (entrada.humanoRespondeuDepoisDaMarca)
    return { acao: "corrigir_motivo", motivo: motivoResolvido(agora), porque: "humano_respondeu" };

  return { acao: "devolver" };
}

type ConversaLida = ConversaEmHandoff & {
  id: string;
  organization_id: string | null;
  contact_id: string | null;
  channel_session_id: string | null;
};

const ATOR = { type: "webhook_source", id: "worker:media-derive" } as const;

/** Chamada pelo worker DEPOIS de gravar `media_derived_status = 'ready'`. */
export async function reagirAConclusaoDeDerivacao(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    conversationId: string;
    messageId: string;
    requestId: string;
    agora?: Date;
  },
): Promise<ReacaoAposDerivacao> {
  const { organizationId, conversationId, messageId, requestId } = entrada;
  const agora = entrada.agora ?? new Date();
  try {
    const { data, error } = await admin
      .from("conversations")
      .select(
        "id, organization_id, contact_id, channel_session_id, status, bot_silenced_until, last_handoff_reason, assigned_to_user_id, assignee_kind, metadata",
      )
      .eq("id", conversationId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) {
      logger.warn("handoff-tecnico: nao consegui ler a conversa", { error: error.message });
      return { acao: "nada", porque: "erro_de_leitura" };
    }
    const conversa = data as ConversaLida | null;
    if (!conversa) return { acao: "nada", porque: "conversa_inexistente" };

    const marca = lerMarcaDeHandoffTecnico(conversa.metadata);
    const humanoRespondeuDepoisDaMarca =
      marca !== null && (await humanoRespondeuDepoisDe(admin, organizationId, conversationId, marca.marcado_em));
    const decisao = decidirReacaoAposDerivacao({ conversa, messageId, agora, humanoRespondeuDepoisDaMarca });
    if (decisao.acao === "nada") return decisao;

    if (decisao.acao === "devolver") {
      let devolvido = false;
      try {
        const r = await devolverAtendimentoAoAgente(
          { supabase: admin, organizationId, actor: ATOR, requestId },
          { conversationId },
        );
        devolvido = r.ok;
      } catch (erro) {
        logger.warn("handoff-tecnico: devolucao lancou", {
          conversationId,
          erro: erro instanceof Error ? erro.message : String(erro),
        });
      }
      if (devolvido) {
        await gravarResolucao(admin, conversa, marca, agora, true);
        await reenfileirarTurno(admin, { organizationId, conversation: conversa, messageId, requestId });
        return { acao: "devolver" };
      }
      // A devolução não saiu (conflito de atribuição, senha/booking, trava): o
      // handoff fica, mas o motivo não pode continuar mentindo.
      const motivo = motivoResolvido(agora);
      await corrigirMotivo(admin, conversationId, organizationId, motivo);
      await gravarResolucao(admin, conversa, marca, agora, false);
      return { acao: "corrigir_motivo", motivo, porque: "devolucao_falhou" };
    }

    await corrigirMotivo(admin, conversationId, organizationId, decisao.motivo);
    await gravarResolucao(admin, conversa, marca, agora, false);
    return decisao;
  } catch (erro) {
    logger.warn("handoff-tecnico: reacao nao aconteceu", {
      conversationId,
      messageId,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return { acao: "nada", porque: "erro" };
  }
}

/**
 * Saiu mensagem de GENTE para o lead depois da marca? `sent_via` `user` é o
 * inbox;
 */
async function humanoRespondeuDepoisDe(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  marcadoEm: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    .in("sent_via", ["user", "external_device"])
    .gt("created_at", marcadoEm)
    .limit(1);
  if (error) {
    logger.warn("handoff-tecnico: nao consegui saber se um humano respondeu", { error: error.message });
    return true;
  }
  return (data ?? []).length > 0;
}

async function corrigirMotivo(
  admin: SupabaseClient,
  conversationId: string,
  organizationId: string,
  motivo: string,
): Promise<void> {
  const { error } = await admin
    .from("conversations")
    .update({ last_handoff_reason: motivo })
    .eq("id", conversationId)
    .eq("organization_id", organizationId);
  if (error) logger.warn("handoff-tecnico: motivo nao corrigido", { error: error.message });
}

/** `resolvido_em` marca que a reação já rodou — uma segunda derivação não repete. */
async function gravarResolucao(
  admin: SupabaseClient,
  conversa: ConversaLida,
  marca: MarcaDeHandoffTecnico | null,
  quando: Date,
  devolvido: boolean,
): Promise<void> {
  if (!marca) return;
  const metadata = {
    ...((conversa.metadata && typeof conversa.metadata === "object"
      ? conversa.metadata
      : {}) as Record<string, unknown>),
    [CHAVE_DO_HANDOFF_TECNICO]: {
      ...marca,
      resolvido_em: quando.toISOString(),
      ...(devolvido ? { devolvido: true } : {}),
    },
  };
  const { error } = await admin
    .from("conversations")
    .update({ metadata })
    .eq("id", conversa.id)
    .eq("organization_id", conversa.organization_id ?? "");
  if (error) logger.warn("handoff-tecnico: marca nao resolvida", { error: error.message });
}

/** Enfileira o turno que não aconteceu. */
async function reenfileirarTurno(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    conversation: ConversaLida;
    messageId: string;
    requestId: string;
  },
): Promise<void> {
  const { organizationId, conversation, messageId, requestId } = entrada;
  const { error } = await admin.rpc("emit_event", {
    p_event_type: "ai_agent.dispatch_requested",
    p_entity_kind: "message",
    p_entity_id: messageId,
    p_payload: {
      organization_id: organizationId,
      conversation_id: conversation.id,
      contact_id: conversation.contact_id,
      channel_session_id: conversation.channel_session_id,
      inbound_message_id: messageId,
    },
    p_metadata: { source: "media-derive-worker", request_id: requestId, motivo: "derivacao_concluiu_apos_handoff" },
    p_organization_id: organizationId,
  });
  if (error) logger.warn("handoff-tecnico: turno nao reenfileirado", { error: error.message });
}
