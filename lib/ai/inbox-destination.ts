import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { InboxKind } from "@/lib/agent-engine/db/repository";
import { inboxKindFromDb, inboxRefKindFromDb } from "@/lib/ai/inbox-kind-db";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { logger } from "@/lib/logger";

/** DTO projetado no servidor. O browser nunca deriva URLs de referências livres. */
export type NoticeDestination =
  | { estado: "disponivel"; rotulo: string; href: string; orientacao?: string }
  | { estado: "sem_permissao" | "indisponivel" | "sem_destino"; orientacao: string };

interface NotificationReference { kind: string; ref_kind: string | null; ref_id: string | null }
interface Target { tabela: string; papel: Role; rotulo: string; href: (id: string, pipelineId?: string) => string; ativo?: boolean }


export const NOTICE_REFERENCES = {
  ai_agent: { tabela: "ai_agents", papel: "admin", rotulo: "Review agent", href: (id: string) => `/app/ai/agents/${id}`, ativo: true },
  agenda_reminder_sender: { tabela: "calendar_appointments", papel: "manager", rotulo: "Set up the reminder channel", href: () => "/app/settings/tenant/agenda" },
  appointment: {tabela:"calendar_appointments",papel:"agent",rotulo:"Open appointment",href:(id:string)=>`/app/agenda?compromisso=${id}`},
  conversation: { tabela: "conversations", papel: "agent", rotulo: "Open conversation", href: (id: string) => `/app/inbox/${id}` },
  contact: { tabela: "contacts", papel: "agent", rotulo: "View contact", href: (id: string) => `/app/contacts/${id}` },
  lead: { tabela: "crm_leads", papel: "agent", rotulo: "Open deal", href: (id: string, pipelineId?: string) => `/app/pipelines/${pipelineId}?lead=${id}` },
  followup_enrollment: { tabela: "followup_enrollments", papel: "viewer", rotulo: "Open follow-up", href: (id: string) => `/app/ai/followups/enrollments/${id}` },
  channel_session: { tabela: "channel_sessions", papel: "admin", rotulo: "Review connection", href: () => "/app/connections", ativo: true },
  ai_knowledge_source: { tabela: "ai_knowledge_sources", papel: "manager", rotulo: "Open knowledge base", href: () => "/app/ai/knowledge/sources" },
  agent_case: { tabela: "agent_cases", papel: "agent", rotulo: "Open conversation", href: (id: string) => `/app/ai/cases?caso=${id}` },
  proposal: { tabela: "crm_proposals", papel: "agent", rotulo: "Open proposal", href: (id: string) => `/app/proposals/${id}` },


  followup_flow: { tabela: "followup_flow_pointers", papel: "manager", rotulo: "Open the flow", href: (id: string) => `/app/ai/followups/${id}` },


  ai_provider_credential: { tabela: "ai_provider_credentials", papel: "admin", rotulo: "Review credential", href: () => "/app/ai/credentials" },

  task: { tabela: "crm_tasks", papel: "agent", rotulo: "Open task", href: () => "/app/tasks" },


  automation_rule_run: { tabela: "automation_rule_runs", papel: "manager", rotulo: "View in automations activity", href: () => "/app/webhooks?aba=atividade" },
} satisfies Record<string, Target>;

export type InboxRefKind = keyof typeof NOTICE_REFERENCES | "organization" | "ai_budget" | "plano" | "job_queue" | "cron_jobs";
type GeneralContext = { papel: Role; href: string; rotulo: string };
interface Policy { refs: readonly InboxRefKind[]; orientacao: string; geral?: GeneralContext }
const EVOLUTION: GeneralContext = { papel: "manager", href: "/app/ai/evolution", rotulo: "Open assistant evolution" };
const CONNECTIONS: GeneralContext = { papel: "admin", href: "/app/connections", rotulo: "Review connections" };

/** Completude em compile time; pares desconhecidos em clones falham fechados. */
export const NOTICE_POLICIES = {


  case_stale: { refs: ["agent_case"], orientacao: "Open the conversation and say what to do: close it, ask the client for information, or hand it off to a person." },


  followup_sem_agente: { refs: ["followup_flow"], orientacao: "Open the agent that handles this number, turn on this flow under «follow-ups it arms» and publish the version." },
  appointment_outcome_required:{refs:["appointment"],orientacao:"Open the appointment and confirm attendance."},
  appointment_recovery_review:{refs:["appointment"],orientacao:"Check the reason and choose the next step on the appointment."},
  routing_unassigned: { refs: ["conversation"], orientacao: "Check the owners in Settings → Support." },
  routing_ia_wait_expired: { refs: ["conversation"], orientacao: "Open the conversation to see how far the AI got. If this keeps happening, check this number's AI agent." },
  qr_rescan: { refs: ["channel_session"], orientacao: "Ask an administrator to review the WhatsApp connection." },
  job_dead: { refs: ["conversation", "job_queue", "cron_jobs"], orientacao: "Check the reason for this alert with an administrator before trying the operation again." },
  event_dead: { refs: [], orientacao: "Ask an administrator to check the processing described in this alert." },


  budget_exceeded: { refs: ["ai_budget", "plano"], orientacao: "Ask the manager to review the AI limit and usage." },
  budget_warning: { refs: ["ai_budget"], orientacao: "Ask the manager to review the AI limit and usage." },


  handoff: { refs: ["conversation", "contact"], orientacao: "Open the conversation: the card at the end of the thread says why the AI handed it off, what it already tried, and whether the client was notified." },
  promotion_review: { refs: [], orientacao: "In the assistant evolution, check the available proposals. This alert doesn't identify a specific proposal.", geral: EVOLUTION },
  judge_unaligned: { refs: [], orientacao: "In the assistant evolution, check the quality evaluation. This alert doesn't identify a specific evaluation.", geral: EVOLUTION },
  followup_dead: { refs: ["followup_enrollment"], orientacao: "Ask the manager to review the follow-up that stopped." },
  snooze_expired: { refs: ["conversation"], orientacao: "Check whether it makes sense to resume the support case described in this alert." },
  next_action_ambiguous: { refs: ["contact"], orientacao: "Check the contact's deals and choose which one the next action belongs to." },
  risk_backlog_seeded: { refs: ["organization"], orientacao: "Review the stalled deals in Radar and define the next step." },
  reactivation_expired: { refs: ["organization"], orientacao: "Check in Radar whether it still makes sense to resume the deals indicated." },
  capabilities_missing: { refs: ["conversation"], orientacao: "Ask the manager to review the tools enabled for this conversation's assistant." },
  message_send_stuck: { refs: ["conversation"], orientacao: "Check the reply that didn't arrive before deciding whether you need to send it again." },
  midia_nao_lida: { refs: [], orientacao: "Ask the manager to review the provider and credentials for reading photos and audio.", geral: { papel: "manager", href: "/app/ai/providers", rotulo: "Review AI providers" } },
  channel_template_review: { refs: [], orientacao: "Check the templates in the WhatsApp via Partner connection. This alert doesn't identify a specific template.", geral: { papel: "admin", href: "/app/connections?aba=parceiro&sub=templates", rotulo: "Review channel templates" } },

  channel_template_review_direct: { refs: ["channel_session"], orientacao: "Open Connections › Official channel templates: the rejected template needs a text fix before going back to review.", geral: { papel: "admin", href: "/app/connections?aba=oficial&sub=templates", rotulo: "Review official channel templates" } },
  channel_number_alert: { refs: ["channel_session"], orientacao: "Ask an administrator to review the number's status in Connections.", geral: CONNECTIONS },


  canal_mudo_sem_numero: { refs: ["channel_session"], orientacao: "Ask an administrator to authorize the test numbers in Connections or open the channel to the public." },


  canal_pausado: { refs: ["channel_session"], orientacao: "If this channel needs to go back in service, resume the pause in Connections — this notice resolves itself once the pause is lifted." },
  promise_unfulfilled: { refs: ["conversation"], orientacao: "Check the appointment described and define who's responsible." },
  contact_proposal_expired: { refs: ["organization"], orientacao: "The suggestion expired. If the information is still relevant, confirm it with the client before editing their record." },
  conhecimento_nao_indexado: { refs: ["ai_knowledge_source"], orientacao: "Ask the manager to review the material and the reason for the failure in the knowledge base." },


  voice_call_missed: { refs: ["contact"], orientacao: "Call back when you can — the caller wasn't answered." },
  proposal_expired_notice: {
    refs: ["proposal"],
    orientacao: "The validity period passed with no decision from the client. Confirm whether the offer is still worth keeping or revise the price.",
  },
  proposal_acceptance_rate_drop: {
    refs: ["organization"],
    orientacao: "The share of accepted proposals has dropped consistently — review the price, term or the default text.",
  },
  proposal_promised_not_created: {
    refs: ["lead"],
    orientacao: "A promised proposal expired without the proposal being created. Open the deal and put together the draft.",
  },


  aviso_de_caso_nao_entregue: { refs: ["agent_case"], orientacao: "This conversation's alert didn't go out on WhatsApp. Open the conversation — it's still waiting — and check the alert connection in Settings." },


  jev_pedido_de_humano: { refs: ["conversation"], orientacao: "Open the conversation and decide whether someone on the team takes over." },
  jev_parar_de_receber: { refs: ["conversation"], orientacao: "Open the conversation and check whether the client really wants to stop receiving messages." },


  proposta_travada: { refs: ["proposal"], orientacao: "Check the proposal before deciding whether you need to send it again." },
  proposta_pronta_para_revisao: {
    refs: ["proposal"],
    orientacao: "The AI drafted this proposal — confirm the suggested template (or choose another) and check that every item has a price before sending.",
  },


  org_reativada: {
    refs: [],
    orientacao: "The AI didn't reply and won't reply on its own to conversations that arrived during the suspension: open the Inbox and look for them in the Queue and Automatic tabs. The appointments and follow-up steps this alert mentions don't come back on their own either: check AI › Follow-ups.",
    geral: { papel: "agent", href: "/app/inbox", rotulo: "Open the Inbox" },
  },


  cobranca: {
    refs: ["plano"],
    orientacao:
      "Open Plan and billing: that's where the payment link, card change and plan change are. Only whoever manages the company sees that screen.",
    geral: { papel: "admin", href: "/app/settings/billing", rotulo: "Open plan and billing" },
  },

  email_de_login_trocado: {
    refs: [],
    orientacao: "Confirm with the person that they recognize the change. If they don't, talk to whoever manages the server.",
    geral: { papel: "admin", href: "/app/team", rotulo: "Open the team" },
  },


  task_due: {
    refs: ["task"],
    orientacao: "Open the task and complete it before the deadline — or reschedule now, if you can already see it won't fit.",
  },
  task_overdue: {
    refs: ["task"],
    orientacao: "The task passed its due date without being completed. Open it and complete it, or reschedule the deadline if it's no longer possible.",
  },


  recuperacao_da_queda: { refs: ["channel_session"], orientacao: "Check in Connections whether the number is back and whether the history from the downtime came in as expected." },


  cliente_sem_resposta_na_queda: { refs: ["conversation"], orientacao: "Open the conversation and reply to the customer — they wrote while the number was down." },


  assinatura_desconectada: { refs: [], orientacao: "The account that pays for the subscription rejected the login. Reconnect in AI › Credentials; this alert resolves itself when the login comes back.", geral: { papel: "admin", href: "/app/ai/credentials", rotulo: "Reconnect the subscription" } },


  other: { refs: ["agenda_reminder_sender", "lead", "conversation", "channel_session", "appointment", "ai_agent", "ai_provider_credential", "agent_case", "automation_rule_run"], orientacao: "Check the situation described in this notification with the person responsible." },
} satisfies Record<InboxKind, Policy>;


const LABEL_BY_KIND: Record<string, string> = {
  message_send_stuck: "Open an affected conversation",
  proposta_travada: "Open proposal",
  voice_call_missed: "Call back",


  followup_sem_agente: "View the stalled flow",

  jev_pedido_de_humano: "Open the conversation",
  jev_parar_de_receber: "Open the conversation",
};

const WITHOUT_DESTINATION: NoticeDestination = { estado: "sem_destino", orientacao: "This notification doesn't have a context that can be opened in this version." };
const UNAVAILABLE: NoticeDestination = { estado: "indisponivel", orientacao: "This context isn't available to you. It may have been removed or your access may have changed." };
const uuid = z.uuid();
function normalized(item: NotificationReference): NotificationReference {
  return {
    kind: inboxKindFromDb(item.kind),
    ref_kind: inboxRefKindFromDb(item.ref_kind),
    ref_id: item.ref_id,
  };
}
function policy(item: NotificationReference): Policy | undefined {
  const kind = inboxKindFromDb(item.kind);
  return Object.hasOwn(NOTICE_POLICIES, kind) ? NOTICE_POLICIES[kind as InboxKind] : undefined;
}
function target(ref: string | null): Target | undefined {
  return ref && Object.hasOwn(NOTICE_REFERENCES, ref) ? NOTICE_REFERENCES[ref as keyof typeof NOTICE_REFERENCES] : undefined;
}
function allows(role: Role, minimum: Role) { return ROLE_RANK[role] >= ROLE_RANK[minimum]; }
function withoutPermission(minimum: Role): NoticeDestination {
  return { estado: "sem_permissao", orientacao: minimum === "admin" ? "Ask the admin to review this context." : "Ask the manager to review this context." };
}

/**
 * Recebe EXCLUSIVAMENTE o client autenticado da request. A RLS é dona da regra
 * own/own_and_unassigned, inclusive em suporte;
 */
export async function resolveNoticeDestinations<T extends NotificationReference>(
  reader: SupabaseClient, organizationId: string, role: Role, items: T[],
): Promise<Array<T & { destination: NoticeDestination }>> {
  const groups = new Map<string, Set<string>>();
  for (const raw of items) {
    const item = normalized(raw);
    const p = policy(item), a = target(item.ref_kind);
    if (!p || !a || !p.refs.includes(item.ref_kind as InboxRefKind) || !allows(role, a.papel) || !uuid.safeParse(item.ref_id).success) continue;
    const ids = groups.get(item.ref_kind!) ?? new Set<string>();
    ids.add(item.ref_id!);
    groups.set(item.ref_kind!, ids);
  }
  const visibleItems = new Map<string, Set<string>>();
  const pipelineByLead = new Map<string, string>();
  await Promise.all([...groups].map(async ([ref, ids]) => {
    const a = target(ref)!;
    try {
      let query = reader.from(a.tabela).select(ref === "lead" ? "id, pipeline_id" : "id").eq("organization_id", organizationId).in("id", [...ids]);
      if (a.ativo) query = query.is("archived_at", null);
      const { data, error } = await query;
      if (error) throw new Error("consulta_indisponivel");
      if (ref === "lead") {
        const leads = (data ?? []) as unknown as Array<{ id: string; pipeline_id: string }>;
        const pipelineIds = [...new Set(leads.map(l => l.pipeline_id).filter(id => uuid.safeParse(id).success))];
        if (pipelineIds.length > 0) {


          const { data: pipelines, error: pipelinesError } = await reader.from("crm_pipelines").select("id").eq("organization_id", organizationId).in("id", pipelineIds);
          if (pipelinesError) throw new Error("consulta_indisponivel");
          const allowedItems = new Set((pipelines ?? []).map((f: { id: string }) => f.id));
          for (const lead of leads) if (allowedItems.has(lead.pipeline_id)) pipelineByLead.set(lead.id, lead.pipeline_id);
        }
        visibleItems.set(ref, new Set(pipelineByLead.keys()));
      } else visibleItems.set(ref, new Set(((data ?? []) as unknown as Array<{ id: string }>).map(row => row.id)));
    } catch {
      // Somente catálogo fechado e contagem. Nunca erro bruto, título, UUID ou payload.
      logger.warn("[inbox] contexto indisponível na projeção", { referencia: ref, quantidade: ids.size });
    }
  }));
  return items.map((raw) => {
    const item = normalized(raw);
    const p = policy(item);
    let destination: NoticeDestination = WITHOUT_DESTINATION;
    if (p) {
      if (item.ref_kind === null && item.ref_id === null) {
        destination = p.geral
          ? allows(role, p.geral.papel) ? { estado: "disponivel", href: p.geral.href, rotulo: p.geral.rotulo, orientacao: p.orientacao } : withoutPermission(p.geral.papel)
          : { estado: "sem_destino", orientacao: p.orientacao };
      } else if (!p.refs.includes(item.ref_kind as InboxRefKind) || !uuid.safeParse(item.ref_id).success) {
        destination = UNAVAILABLE;
      } else {
        const a = target(item.ref_kind);
        if (a) {
          destination = !allows(role, a.papel) ? withoutPermission(a.papel)
            : visibleItems.get(item.ref_kind!)?.has(item.ref_id!)
              ? { estado: "disponivel", rotulo: LABEL_BY_KIND[item.kind] ?? a.rotulo, href: a.href(item.ref_id!, pipelineByLead.get(item.ref_id!)) }
              : UNAVAILABLE;
        } else if (item.ref_kind === "ai_budget" || item.ref_kind === "organization") {
          destination = item.ref_id !== organizationId ? UNAVAILABLE
            : item.kind === "contact_proposal_expired" ? { estado: "sem_destino", orientacao: p.orientacao }
            : !allows(role, item.ref_kind === "ai_budget" ? "manager" : "agent") ? withoutPermission("manager")
            : { estado: "disponivel", href: item.ref_kind === "ai_budget" ? "/app/ai/usage" : "/app/radar", rotulo: item.ref_kind === "ai_budget" ? "Open AI usage" : "Open Radar" };
        } else if (item.ref_kind === "plano") {

          destination = item.ref_id !== organizationId ? UNAVAILABLE
            : !allows(role, "admin") ? withoutPermission("admin")
            : { estado: "disponivel", href: "/app/settings/billing", rotulo: "Open plan and billing" };
        } else destination = { estado: "sem_destino", orientacao: p.orientacao };
      }
    }
    return { ...raw, destination };
  });
}


export const INBOX_MINIMUM_ROLE: Role = "agent";


export function isNoticeVisibleTo(userId: string): string {
  return `recipient_user_id.is.null,recipient_user_id.eq.${userId}`;
}
