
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
  sector_id?: string | null;
  assigned_to_user_name: string | null;
  assignee_kind: string | null;
  assigned_at: string | null;
  last_inbound_at: string | null;
  awaiting_since?: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  unread_count_for_assignee: number;
  is_group: boolean;
  group_chat_id: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  snooze_until: string | null;
  bot_silenced_until: string | null;
  comando_da_conversa?: string | null;
  automatico_da_conversa?: boolean | null;
  last_handoff_at: string | null;
  last_handoff_reason?: string | null;
  usable_for_rag?: boolean;
  created_at: string;
  updated_at: string;
}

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
  media_derived_text?: string | null;
  media_derived_status?: string | null;
  sent_via: SentVia;
  sent_by_user_id: string | null;
  sent_by_user_name?: string | null;
  sent_on_behalf_of_user_id?: string | null;
  sent_at: string;
  delivered_at: string | null;
  read_at: string | null;
  metadata: Record<string, unknown>;
  edited_at: string | null;
  revoked_at: string | null;
  texto_retido?: boolean;
  reply_to_message_id: string | null;
  created_at: string;
  updated_at?: string;
  template_name?: string | null;
  template_language?: string | null;
}

export interface Note {
  id: string;
  conversation_id: string;
  body: string;
  created_by_user_id: string | null;
  created_by_name: string | null;
  created_at: string;
  media_storage_path: string | null;
  media_mime: string | null;
  media_size_bytes: number | null;
  media_expired_at: string | null;
  media_retention_days: number | null;
}

export function ackToStatus(ack: number | null | undefined): Message["status"] | null {
  if (ack == null) return null;
  if (ack >= 3) return "read";
  if (ack >= 2) return "delivered";
  if (ack >= 1) return "sent";
  return null;
}
