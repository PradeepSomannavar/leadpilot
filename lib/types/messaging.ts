/**
 * Shapes canônicos das tabelas conversations e messages (Spec 03).
 * Espelha o schema do Postgres — atualizar aqui quando a migration mudar.
 */

export interface Conversation {
  id: string;
  organization_id: string;
  contact_id: string;
  channel_session_id: string;
  channel: string;
  status: string;
  status_changed_at: string;
  service_revision?: number;
  service_closed_at?: string | null;
  service_started_at?: string | null;
  current_demanda_id?: string | null;
  assigned_to_user_id: string | null;
  /** A FILA da conversa (migration 9062): o setor para onde ela foi classificada. */
  sector_id?: string | null;
  /**
   * Cópia desnormalizada do nome de quem atende (migration 0202), escrita por
   * `fn_conversation_assign` no mesmo UPDATE que grava `assigned_to_user_id`. …
   */
  assigned_to_user_name: string | null;
  assignee_kind: string | null;
  assigned_at: string | null;
  last_inbound_at: string | null;
  /**
   * A régua da Fila (migration 0267, issue #990): o instante da mensagem do
   * cliente MAIS ANTIGA que ninguém respondeu ainda — `min(sent_at)` dos inbound …
   */
  awaiting_since?: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  unread_count_for_assignee: number;
  is_group: boolean;
  group_chat_id: string | null;
  tags: string[];
  /**
   * jsonb livre, por conversa. Entre outras marcas, mora aqui
   * `ai_com_dono:
   */
  metadata: Record<string, unknown>;
  snooze_until: string | null;
  /**
   * Até quando o atendimento automático está desligado nesta conversa
   * (`'infinity'` depois de passar para uma pessoa).
   */
  bot_silenced_until: string | null;
  /**
   * Campo CALCULADO pelo banco (migration 0203) — não é coluna, e por isso não vem
   * em `select=*`: quem o quiser tem de pedi-lo por nome.
   */
  comando_da_conversa?: string | null;
  /**
   * Há agente que vai responder ESTA conversa? (migration 9331, issue #4012) —
   * outro campo CALCULADO, e a segunda metade do mesmo fato:
   */
  automatico_da_conversa?: boolean | null;
  last_handoff_at: string | null;
  /**
   * Por que o automático está parado. Diferencia o handoff formal de uma pausa
   * por resposta no celular (`comandoDaConversa` escolhe o motivo da tela).
   */
  last_handoff_reason?: string | null;
  /**
   * A conversa está marcada como EXEMPLO para o agente aprender (#3006) — o
   * opt-in de LGPD (L-08) que a rota `POST .../usable-for-rag` liga e que o …
   */
  usable_for_rag?: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Espelha o CHECK `messages_sent_via_check` do banco. O alias exportado existe
 * para o invariante banco×TypeScript ler a fonte real do vocabulário, sem criar …
 */
export type SentVia = "user" | "ai" | "system" | "external_device" | "automation" | "crm";

export interface Message {
  id: string;
  organization_id: string;
  conversation_id: string;
  channel_session_id: string;
  contact_id: string;
  external_id: string | null;
  type: string;
  direction: "inbound" | "outbound";
  status: string;
  ack: number | null;
  error_code: string | null;
  error_message: string | null;
  body: string | null;
  media_url: string | null;
  media_mime: string | null;
  media_size_bytes: number | null;
  media_storage_path: string | null;
  /**
   * Transcrição de mídia derivada (áudio→texto). Só disponível quando
   * `media_derived_status === 'ready'`.
   */
  media_derived_text?: string | null;
  media_derived_status?: string | null;
  // Espelha o CHECK do banco (messages_sent_via_check): 'crm', 'external_device',
  // 'automation', 'ai', 'user', 'system'.
  sent_via: SentVia;
  sent_by_user_id: string | null;
  /** O NOME de quem enviou (#4031) — e por que ele não é coluna. */
  sent_by_user_name?: string | null;
  /**
   * Quem DECIDIU o envio quando o que apertou foi um token (#1613, migration
   * 0416) — a pessoa "em nome de" quem a integração mandou.
   */
  sent_on_behalf_of_user_id?: string | null;
  sent_at: string;
  delivered_at: string | null;
  read_at: string | null;
  metadata: Record<string, unknown>;
  /**
   * Quando o AUTOR editou no aplicativo (migration 0143). `body` já é a versão
   * nova;
   */
  edited_at: string | null;
  /** Quando o AUTOR apagou para todos. A linha fica; o texto não é mostrado. */
  revoked_at: string | null;
  /** A linha apagada pelo CONTATO ainda tem texto guardado (#4500). */
  texto_retido?: boolean;
  /** A mensagem que esta responde (citação). `null` = envio solto. */
  reply_to_message_id: string | null;
  created_at: string;
  /**
   * Última escrita na linha (trigger `trg_messages_updated_at`). É o relógio do
   * reenvio (`lib/messaging/reenvio.ts`):
   */
  updated_at?: string;
  /**
   * O modelo aprovado pelo qual a mensagem saiu (`type = 'template'`). Opcionais:
   * ausentes em linhas montadas fora do `MSG_COLS`.
   */
  template_name?: string | null;
  template_language?: string | null;
}

/** Nota interna de conversa (Onda 5.2) — nunca vai ao cliente, tabela separada de messages. */
export interface Note {
  id: string;
  conversation_id: string;
  body: string;
  created_by_user_id: string | null;
  created_by_name: string | null;
  created_at: string;
  /**
   * O anexo da nota (#1863, F3), em `internal-media` — nunca no
   * `whatsapp-media`, que é o bucket do canal do cliente.
   */
  media_storage_path: string | null;
  media_mime: string | null;
  media_size_bytes: number | null;
  /**
   * O rastro da retenção por idade (#3756): quando o prazo da organização apaga
   * o anexo, o passo 2c de `fn_enfileirar_midia_vencida` zera os três ponteiros …
   */
  media_expired_at: string | null;
  media_retention_days: number | null;
}

/**
 * Mapeia o ack do WAHA para o status de `messages.status` quando o aviso MUDA o
 * status. Valores do WAHA:
 */
export function ackToStatus(ack: number | null | undefined): Message["status"] | null {
  if (ack == null) return null;
  if (ack >= 3) return "read";
  if (ack >= 2) return "delivered";
  if (ack >= 1) return "sent";
  return null;
}
