import type { AnexosDoCampoNoCard } from "@/lib/kanban/anexos-no-card";
import type { ScoreBand } from "@/lib/kanban/score-band";
import type { ResumoDasTarefas } from "@/lib/tarefas/tipos";

/**
 * Canonical Lead shape returned by the `/api/v1/leads/*` endpoints.
 * Mirrors `crm_leads` columns (Spec 04 §schema).
 */
export type LeadStatus = "open" | "won" | "lost";

/**
 * 0070 — o dono do negócio é humano ou agente de IA (mesmo padrão de
 * `conversations.assignee_kind`, 0032). `null` = sem dono.
 */
export type OwnerKind = "user" | "ai" | null;

/**
 * Identidade do agente dono, resolvida no servidor e anexada ao lead pela rota
 * do board. **Não é coluna** de `crm_leads`.
 */
export interface LeadOwnerAgent {
  id: string;
  name: string;
  /** Versão publicada no momento da leitura — nunca congelada no lead. */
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
  /**
   * O VALOR ÚNICO do contrato — setup, implantação, matrícula (fatia 1 da
   * #3602). Continua sendo a MESMA coluna de sempre:
   */
  value_cents: number | null;
  /**
   * A MENSALIDADE (fatia 1 da #3602), separada do valor único de propósito.
   * Somar os dois num número só é o defeito que a issue descreve:
   */
  recurring_value_cents?: number | null;
  /** Periodicidade da recorrência — a v1 conhece `monthly` (`valor-recorrente.ts`). */
  recurring_period?: "monthly" | null;
  /** Duração em meses; `null` = sem prazo (diferente de "12 meses"). */
  recurring_months?: number | null;
  currency: string | null;
  owner_user_id: string | null;
  /** 0070: quem é dono do negócio — humano, agente de IA, ou ninguém. */
  owner_kind: OwnerKind;
  /** 0070: identidade do agente dono (ai_agents.id), nunca a versão. */
  owner_agent_id: string | null;
  /** Derivado (não é coluna): quem é o agente dono — ver LeadOwnerAgent. */
  owner_agent?: LeadOwnerAgent | null;
  /**
   * Derivado (não é coluna): o NOME do responsável humano, resolvido no
   * servidor por quadro, nunca por card (`lib/kanban/nome-do-dono.ts`). …
   */
  owner_user_name?: string | null;
  /** Derivado: `true` quando o responsável humano não está mais na equipe. */
  owner_user_removed?: boolean;
  /**
   * Derivado (não é coluna): a próxima ação que o agente propôs para o CONTATO,
   * já roteada para o negócio ativo dele.
   */
  next_action?: { label: string; seq: number; proposed_at: string } | null;
  /** Derivado (não é coluna): o score vem de `crm_lead_scores` por LEFT JOIN. */
  /**
   * Derivado (não é coluna): a conversa mais recente do CONTATO deste negócio,
   * com a última mensagem — o atalho do quadro para o inbox.
   */
  conversa?: {
    id: string;
    /** O que a lista do inbox mostra: última mensagem, já truncada na origem. */
    preview: string | null;
    last_message_at: string | null;
    unread: number;
  } | null;
  score?: {
    probability: number;
    reason: string;
    /** A faixa PERSISTIDA. A UI não a recalcula — ver lib/kanban/score-band.ts. */
    band: ScoreBand;
    factors: Array<{ pontos: number; frase: string; ancora?: { kind: string; id: string } }>;
    at: string | null;
  } | null;
  assigned_at: string | null;
  last_activity_at: string | null;
  /** 0071: quando o lead ENTROU no estágio atual. Carimbado por trigger. */
  stage_changed_at: string | null;
  expected_close_date: string | null;
  closed_at: string | null;
  source: string;
  source_metadata: Record<string, unknown>;
  external_id: string | null;
  custom_fields: Record<string, unknown>;
  tags: string[];
  /** Derivado (não é coluna): os marcadores do CONTATO deste negócio. */
  contact_tags?: string[];
  /**
   * Derivado (não é coluna): telefone, e-mail e links (Instagram, site, Google
   * Meu Negócio…) do CONTATO deste negócio — o que o card do funil mostra sem …
   */
  contact_phone?: string;
  contact_email?: string;
  contact_links?: Array<{ tipo: string; href: string }>;
  /**
   * Derivado (não é coluna): os marcadores das CONVERSAS do contato deste
   * negócio — a terceira caixa, "Tags da conversa" no painel do Inbox, onde a …
   */
  conversation_tags?: string[];
  /**
   * Derivado (não é coluna): as tarefas EM ABERTO presas a este negócio
   * (`crm_tasks.lead_id`), e quantas delas já passaram do prazo — o selo do …
   */
  tarefas?: ResumoDasTarefas;
  /**
   * Derivado (não é coluna): o que os campos `file` do funil TÊM neste negócio
   * — o bloco que o card desenha sem abrir o dossiê (#2829, fatia 1).
   */
  anexos?: AnexosDoCampoNoCard[];
  created_at: string;
  updated_at: string;
  created_by_user_id: string | null;
}
