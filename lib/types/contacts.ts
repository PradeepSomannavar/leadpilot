/**
 * Domain types for Contacts (EPIC-05).
 * Mirror the verified `contacts` schema (see CLAUDE.md / Spec 05).
 */
import type { ContactType } from "@/lib/schemas/contacts";

export type TipoDeTelefone = "fixo" | "celular" | "outro";
export type WhatsappDoTelefone = "sim" | "nao" | "nao_sei";
export type OrigemDoTelefone = "manual" | "fusao" | "importacao" | "prospeccao" | "whatsapp";

export interface TelefoneExtra {
  id: string;
  phone_number: string;
  type: TipoDeTelefone;
  whatsapp: WhatsappDoTelefone;
  label: string | null;
  origin: OrigemDoTelefone;
  created_at: string;
}

export interface Contact {
  id: string;
  organization_id: string;
  name: string | null;
  display_name: string | null;
  address_book_name?: string | null;
  zip_code?: string | null;
  street?: string | null;
  number?: string | null;
  complement?: string | null;
  district?: string | null;
  city?: string | null;
  state?: string | null;
  email: string | null;
  email_normalized: string | null;
  phone_number: string | null;
  phone_type?: TipoDeTelefone | null;
  phone_whatsapp?: WhatsappDoTelefone | null;
  phone_label?: string | null;
  additional_phones?: TelefoneExtra[];
  cpf_available: boolean;
  birthdate: string | null;
  is_blocked: boolean;
  blocked_reason: string | null;
  is_personal: boolean;
  contact_type?: ContactType;
  ai_opt_out: boolean;
  is_anonymized: boolean;
  anonymized_at: string | null;
  is_merged_into: string | null;
  merged_at: string | null;
  person_id?: string | null;
  consent: Record<string, unknown>;
  tags: string[];
  source: string;
  source_metadata: Record<string, unknown>;
  custom_fields: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  last_activity_at: string | null;
  first_service_at: string | null;
  conversa?: {
    id: string;
    preview: string | null;
    last_message_at: string | null;
    unread: number;
  };
}

/**
 * Polymorphic timeline item — surface from `crm_lead_activities`.
 * `source_module` is text (whatsapp | crm | nuvemshop | ai | system | ...).
 */
export interface TimelineItem {
  id: string;
  organization_id: string;
  lead_id: string;
  contact_id: string | null;
  source_module: string;
  source_id: string | null;
  type: string;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  performed_at: string;
  performed_by_user_id: string | null;
  actor_kind?: string | null;
  actor_agent_id?: string | null;
  reason?: string | null;
  evidence?: Record<string, unknown> | null;
}

export interface TimelineItemView extends TimelineItem {
  actor_agent_name?: string | null;
  actor_user_name?: string | null;
}
