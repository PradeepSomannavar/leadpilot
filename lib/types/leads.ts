import type { CardFieldAttachments } from "@/lib/kanban/anexos-no-card";
import type { ScoreBand } from "@/lib/kanban/score-band";
import type { ResumoDasTarefas } from "@/lib/tarefas/tipos";

/**
 * Canonical Lead shape returned by the `/api/v1/leads/*` endpoints.
 * Mirrors `crm_leads` columns (Spec 04 §schema).
 */
export type LeadStatus = "open" | "won" | "lost";

export type OwnerKind = "user" | "ai" | null;

export interface LeadOwnerAgent {
  id: string;
  name: string;
  version_number: number | null;
}

export interface Lead {
  id: string;
  organization_id: string;
  pipeline_id: string;
  stage_id: string;
  contact_id: string | null;
  title: string;
  description: string | null;
  status: LeadStatus;
  lost_reason: string | null;
  position_in_stage: number;
  value_cents: number | null;
  recurring_value_cents?: number | null;
  recurring_period?: "monthly" | null;
  recurring_months?: number | null;
  currency: string | null;
  owner_user_id: string | null;
  owner_kind: OwnerKind;
  owner_agent_id: string | null;
  owner_agent?: LeadOwnerAgent | null;
  owner_user_name?: string | null;
  owner_user_removed?: boolean;
  next_action?: { label: string; seq: number; proposed_at: string } | null;
  conversa?: {
    id: string;
    preview: string | null;
    last_message_at: string | null;
    unread: number;
  } | null;
  score?: {
    probability: number;
    reason: string;
    band: ScoreBand;
    factors: Array<{ pontos: number; frase: string; ancora?: { kind: string; id: string } }>;
    at: string | null;
  } | null;
  assigned_at: string | null;
  last_activity_at: string | null;
  stage_changed_at: string | null;
  expected_close_date: string | null;
  closed_at: string | null;
  source: string;
  source_metadata: Record<string, unknown>;
  external_id: string | null;
  custom_fields: Record<string, unknown>;
  tags: string[];
  contact_tags?: string[];
  contact_phone?: string;
  contact_email?: string;
  contact_links?: Array<{ tipo: string; href: string }>;
  conversation_tags?: string[];
  tarefas?: ResumoDasTarefas;
  anexos?: CardFieldAttachments[];
  created_at: string;
  updated_at: string;
  created_by_user_id: string | null;
}
