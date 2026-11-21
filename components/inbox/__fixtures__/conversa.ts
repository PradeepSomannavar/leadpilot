/** Conversa mínima VÁLIDA para testar `ConversationListItem`. */
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const conversation: ConversationWithContact = {
  id: "conv-1",
  organization_id: "org-1",
  contact_id: "contact-1",
  channel_session_id: "channel-1",
  channel: "whatsapp",
  status: "open",
  status_changed_at: "2026-09-08T12:00:00.000Z",
  service_revision: 1,
  service_closed_at: null,
  service_started_at: null,
  current_demanda_id: null,
  assigned_to_user_id: null,
  assigned_to_user_name: null,
  assignee_kind: null,
  assigned_at: null,
  last_inbound_at: "2026-09-08T12:00:00.000Z",
  awaiting_since: null,
  last_outbound_at: null,
  last_message_at: "2026-09-08T12:00:00.000Z",
  last_message_preview: "bom dia",
  unread_count_for_assignee: 0,
  is_group: false,
  group_chat_id: null,
  tags: [],
  metadata: {},
  snooze_until: null,
  created_at: "2026-09-08T12:00:00.000Z",
  updated_at: "2026-09-08T12:00:00.000Z",
  bot_silenced_until: null,
  last_handoff_at: null,
  comando_da_conversa: "aguardando",
  // O número do exemplo tem quem atenda (#4012): a fixture é a conversa da fila
  // por silêncio/dono, não por falta de agente.
  automatico_da_conversa: true,
  // A conversa do exemplo NÃO está marcada como exemplo para a IA (#3006):
  usable_for_rag: false,
  contacts: {
    id: "contact-1",
    display_name: "Maria",
    name: "Maria",
    phone_number: "+5521999990000",
    tags: [],
    is_blocked: false,
    is_anonymized: false,
    is_personal: false,
  },
  channel_sessions: {
    phone_number: "+5521988880000",
    display_name: "WhatsApp",
    // Sem nomear o provider (doutrina restrição-de-canal) — o teste não
    // pergunta pela capacidade dele, um rótulo neutro basta.
    provider: "canal-de-teste",
  },
};

export const conversaDeExemplo = {
  conversation,
  props: {
    isSelected: false,
    onSelect: () => {},
  },
};
