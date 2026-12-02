
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export type DonoDoCampo =

  | "contato"
  /** `conversations.contact_id`. */
  | "conversa"
  /** `calendar_appointments.contact_id`. */
  | "compromisso"
  /** `cron_jobs.contact_id` (retorno: `kind='at'`, `job_kind='followup_turn'`). */
  | "retorno"
  /** `agent_cases.conversation_id` → `conversations.contact_id`. */
  | "chamado"
  /** `target_id` cujo dono depende de `target_kind` (conversation|contact|lead). */
  | "alvo_de_tag"
  /** `lead_id`: quem guarda é `negocioDaEscritaDoTurno`, em `tools.ts`. */
  | "negocio"
  /** Não é registro de cliente: funil, etapa, usuário, fluxo. */
  | "configuracao";

export const ESCOPO_DAS_ESCRITAS: Readonly<Record<string, Readonly<Record<string, DonoDoCampo>>>> = {

  crm_book_appointment: { contact_id: "contato", owner_user_id: "configuracao" },
  crm_find_and_book_appointment: { contact_id: "contato", owner_user_id: "configuracao" },
  crm_reschedule_appointment: { appointment_id: "compromisso" },
  crm_cancel_appointment: { appointment_id: "compromisso" },
  crm_confirm_appointment: { appointment_id: "compromisso" },
  crm_set_appointment_outcome: { appointment_id: "compromisso" },


  crm_propose_contact_field: { contact_id: "contato" },
  crm_create_conversation_draft: { conversation_id: "conversa" },
  crm_assign_conversation: { conversation_id: "conversa", to_user_id: "configuracao" },


  crm_set_conversation_sector: { conversation_id: "conversa", sector_id: "configuracao" },
  crm_manage_tags: { target_id: "alvo_de_tag" },
  crm_send_whatsapp_message: { conversation_id: "conversa" },


  crm_send_material: { conversation_id: "conversa", material_id: "configuracao" },
  crm_request_human_handoff: { conversation_id: "conversa", target_user_id: "configuracao" },
  crm_resume_ai_attendance: { conversation_id: "conversa" },


  crm_add_case_note: { case_id: "chamado" },
  crm_close_human_case: { case_id: "chamado" },


  crm_create_lead: {
    contact_id: "contato",
    pipeline_id: "configuracao",
    stage_id: "configuracao",
    owner_user_id: "configuracao",
    owner_agent_id: "configuracao",
  },
  crm_update_lead: {
    lead_id: "negocio",
    contact_id: "contato",
    owner_user_id: "configuracao",
    owner_agent_id: "configuracao",
  },
  crm_move_lead_stage: { lead_id: "negocio", to_stage_id: "configuracao" },
  crm_retomar_lead: { lead_id: "negocio", stage_id: "configuracao" },
  crm_close_demand: { lead_id: "negocio" },
  crm_propose_reactivation: { lead_id: "negocio" },
  crm_draft_proposal: { lead_id: "negocio", conversation_id: "conversa" },


  crm_propose_lead_fields_from_document: {
    lead_id: "negocio",

    attachment_id: "negocio",
  },


  crm_schedule_followup: { lead_id: "negocio", contact_id: "contato" },
  crm_cancel_followup: { followup_id: "retorno" },
  crm_enroll_followup_flow: { contact_id: "contato", flow_id: "configuracao" },


  crm_save_org_memory: {},
};

export type VereditoDaEscrita =
  | { permitido: true }
  | { permitido: false; motivo: "fora_da_conversa" | "indisponivel" | "escrita_sem_escopo_do_turno"; mensagem: string };

const OUTSIDE_CONVERSATION = {
  permitido: false,
  motivo: "fora_da_conversa",
  mensagem:
    "this conversation is with another person — a record that isn't this customer's isn't yours to change; carry on the conversation with whoever is talking.",
} as const;


async function existsForContact(
  supabase: SupabaseClient,
  table: string,
  organizationId: string,
  contact: string,
  id: string,
  extra: Record<string, string> = {},
): Promise<boolean> {
  let q = supabase
    .from(table)
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .eq("contact_id", contact);
  for (const [column, value] of Object.entries(extra)) q = q.eq(column, value);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(error.message);
  return data !== null;
}

async function isContactField(
  supabase: SupabaseClient,
  organizationId: string,
  contact: string,
  owner: DonoDoCampo,
  id: string,
  args: Record<string, unknown>,
): Promise<boolean> {
  switch (owner) {
    case "negocio":
    case "configuracao":
      return true;
    case "contato":
      return id.toLowerCase() === contact.toLowerCase();
    case "conversa":
      return existsForContact(supabase, "conversations", organizationId, contact, id);
    case "compromisso":
      return existsForContact(supabase, "calendar_appointments", organizationId, contact, id);
    case "retorno":
      return existsForContact(supabase, "cron_jobs", organizationId, contact, id, {
        kind: "at",
        job_kind: "followup_turn",
      });
    case "chamado": {


      const conversations = await supabase
        .from("conversations")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("contact_id", contact);
      if (conversations.error) throw new Error(conversations.error.message);
      const ids = (conversations.data ?? []).map((c) => (c as { id: string }).id);
      const caseValue = await supabase
        .from("agent_cases")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("id", id)
        .in("conversation_id", ids)
        .maybeSingle();
      if (caseValue.error) throw new Error(caseValue.error.message);
      return caseValue.data !== null;
    }
    case "alvo_de_tag":
      switch (args.target_kind) {
        case "contact":
          return id.toLowerCase() === contact.toLowerCase();
        case "conversation":
          return existsForContact(supabase, "conversations", organizationId, contact, id);
        case "lead":
          return existsForContact(supabase, "crm_leads", organizationId, contact, id);
        default:
          return false;
      }
  }
}


export async function escritaCabeNoTurno(
  supabase: SupabaseClient,
  organizationId: string,
  turnContact: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<VereditoDaEscrita> {


  const fields = Object.hasOwn(ESCOPO_DAS_ESCRITAS, tool)
    ? ESCOPO_DAS_ESCRITAS[tool]
    : undefined;
  if (!fields) {
    return {
      permitido: false,
      motivo: "escrita_sem_escopo_do_turno",
      mensagem: "this action isn't available during a conversation; carry on the conversation normally.",
    };
  }
  try {
    for (const [field, owner] of Object.entries(fields)) {
      const value = args[field];
      if (value === undefined || value === null) continue;
      if (typeof value !== "string") return OUTSIDE_CONVERSATION;
      if (!(await isContactField(supabase, organizationId, turnContact, owner, value, args))) {
        return OUTSIDE_CONVERSATION;
      }
    }
  } catch (err) {
    logger.warn("escopo da escrita do turno: consulta falhou", {
      tool: tool,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      permitido: false,
      motivo: "indisponivel",
      mensagem: "couldn't check this conversation's record right now; try again.",
    };
  }
  return { permitido: true };
}
