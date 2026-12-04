


export const ESCOPO_VAZIO: readonly string[] = [];


export type AlvoDeFunil =

  | "pipeline_no_argumento"

  | "funil_vem_do_lead"

  | "alvo_polimorfico"

  | "funil_vem_do_contato"
  /**
   * Não toca funil nenhum. Declarado — e não ausente — porque "não se aplica" e
   * "ninguém decidiu" precisam ser distinguíveis: a segunda é bloqueada.
   */
  | "sem_funil";

export const ALVO_DE_FUNIL: Record<string, AlvoDeFunil> = {

  crm_create_lead: "pipeline_no_argumento",
  crm_update_lead: "funil_vem_do_lead",
  crm_move_lead_stage: "funil_vem_do_lead",


  crm_close_demand: "funil_vem_do_lead",
  crm_manage_tags: "alvo_polimorfico",


  crm_propose_reactivation: "funil_vem_do_lead",

  crm_propose_lead_fields_from_document: "funil_vem_do_lead",


  crm_draft_proposal: "funil_vem_do_lead",


  crm_retomar_lead: "funil_vem_do_lead",



  crm_schedule_followup: "funil_vem_do_lead",
  crm_cancel_followup: "funil_vem_do_lead",


  crm_enroll_followup_flow: "funil_vem_do_contato",


  crm_book_appointment: "funil_vem_do_contato",


  crm_find_and_book_appointment: "funil_vem_do_contato",
  crm_reschedule_appointment: "sem_funil",
  crm_cancel_appointment: "sem_funil",


  crm_confirm_appointment: "sem_funil",
  crm_set_appointment_outcome: "sem_funil",


  crm_send_whatsapp_message: "sem_funil",


  crm_send_material: "sem_funil",


  crm_publish_whatsapp_status: "sem_funil",


  crm_start_conversation_and_send: "sem_funil",
  crm_add_case_note: "sem_funil",
  crm_close_human_case: "sem_funil",
  crm_assign_conversation: "sem_funil",

  crm_set_conversation_sector: "sem_funil",
  crm_resume_ai_attendance: "sem_funil",
  crm_save_org_memory: "sem_funil",
  crm_propose_contact_field: "sem_funil",


  crm_create_conversation_draft: "sem_funil",

  crm_create_stage: "sem_funil",
  crm_update_stage: "sem_funil",
  crm_archive_stage: "sem_funil",
  crm_create_webhook_source: "sem_funil",
  crm_set_webhook_source_active: "sem_funil",
  crm_set_automation_rule_active: "sem_funil",
};


export type ResolucaoDeContato =
  | { tipo: "lead"; leadId: string }

  | { tipo: "sem_lead" }

  | { tipo: "ambiguo"; quantos: number };

export type VereditoDoEscopo =
  | { permitido: true }
  /** O funil existe e não está marcado: restrição DELIBERADA de quem configurou. */
  | { permitido: false; motivo: "funil_fora_do_escopo"; pipelineId: string }

  | { permitido: false; motivo: "escopo_vazio" }
  /** Escrita nova que ninguém classificou. Recusa por vacuidade. */
  | { permitido: false; motivo: "ferramenta_nao_classificada"; ferramenta: string }

  | { permitido: false; motivo: "indisponivel"; detalhe?: string };

export function podeOperarNoFunil(
  scope: readonly string[] | null | undefined,
  pipelineId: string | null | undefined,
): VereditoDoEscopo {
  const markedItems = scope ?? ESCOPO_VAZIO;
  if (markedItems.length === 0) return { permitido: false, motivo: "escopo_vazio" };
  if (!pipelineId) {
    // Sem saber o funil não há como autorizar — mas isto é falta de INFORMAÇÃO,
    // não veredito sobre o card. Ver `indisponivel` abaixo.
    return { permitido: false, motivo: "indisponivel", detalhe: "target pipeline not resolved" };
  }
  return markedItems.includes(pipelineId)
    ? { permitido: true }
    : { permitido: false, motivo: "funil_fora_do_escopo", pipelineId };
}


export async function podeChamarFerramenta(entry: {
  ferramenta: string;
  argumentos: Record<string, unknown>;
  escopo: readonly string[] | null | undefined;
  ehEscrita: boolean;
  resolvePipelineDoLead: (leadId: string) => Promise<string | null>;

  resolveLeadDoContato?: (contactId: string) => Promise<ResolucaoDeContato>;
}): Promise<VereditoDoEscopo> {


  if (!entry.ehEscrita) return { permitido: true };

  const target = ALVO_DE_FUNIL[entry.ferramenta];
  if (target === undefined) {


    return {
      permitido: false,
      motivo: "ferramenta_nao_classificada",
      ferramenta: entry.ferramenta,
    };
  }


  switch (target) {
    case "sem_funil":
      return { permitido: true };

    case "pipeline_no_argumento": {
      const p = entry.argumentos.pipeline_id;
      return podeOperarNoFunil(entry.escopo, typeof p === "string" ? p : null);
    }

    case "alvo_polimorfico": {

      if (entry.argumentos.target_kind !== "lead") return { permitido: true };
      const id = entry.argumentos.target_id;
      if (typeof id !== "string") {
        return { permitido: false, motivo: "indisponivel", detalhe: "target_id ausente" };
      }
      return resolveByLead(entry, id);
    }

    case "funil_vem_do_lead": {
      const leadId = entry.argumentos.lead_id;
      if (typeof leadId !== "string") {

        return { permitido: true };
      }
      return resolveByLead(entry, leadId);
    }

    case "funil_vem_do_contato": {
      const contactId = entry.argumentos.contact_id;
      if (typeof contactId !== "string") {
        return { permitido: false, motivo: "indisponivel", detalhe: "contact_id ausente" };
      }
      if (!entry.resolveLeadDoContato) {

        return { permitido: false, motivo: "indisponivel", detalhe: "resolvedor de contato ausente" };
      }

      let r: ResolucaoDeContato;
      try {
        r = await entry.resolveLeadDoContato(contactId);
      } catch (e) {
        return {
          permitido: false,
          motivo: "indisponivel",
          detalhe: e instanceof Error ? e.message.slice(0, 120) : "failed to resolve the contact",
        };
      }


      if (r.tipo === "sem_lead") return { permitido: true };



      if (r.tipo === "ambiguo") {
        return {
          permitido: false,
          motivo: "indisponivel",
          detalhe: `contact with ${r.quantos} open deals: confirm which before marking`,
        };
      }

      return resolveByLead(entry, r.leadId);
    }

    default: {


      const notHandled: never = target;
      return {
        permitido: false,
        motivo: "ferramenta_nao_classificada",
        ferramenta: `${entry.ferramenta} (target not handled: ${String(notHandled)})`,
      };
    }
  }
}

async function resolveByLead(
  entry: {
    escopo: readonly string[] | null | undefined;
    resolvePipelineDoLead: (leadId: string) => Promise<string | null>;
  },
  leadId: string,
): Promise<VereditoDoEscopo> {
  let pipelineId: string | null;
  try {
    pipelineId = await entry.resolvePipelineDoLead(leadId);
  } catch (e) {
    return {
      permitido: false,
      motivo: "indisponivel",
      detalhe: e instanceof Error ? e.message.slice(0, 120) : "failed to resolve the pipeline",
    };
  }


  if (pipelineId === null) {
    return { permitido: false, motivo: "indisponivel", detalhe: "lead not found" };
  }
  return podeOperarNoFunil(entry.escopo, pipelineId);
}


export function recusaParaOModelo(v: VereditoDoEscopo): string | null {
  if (v.permitido) return null;
  switch (v.motivo) {
    case "escopo_vazio":
      return (
        "this assistant doesn't have any pipeline enabled to work on deals yet. Don't try another way — whoever looks after the system needs to enable it in the settings."
      );
    case "funil_fora_do_escopo":
      return (
        "this deal is in a pipeline outside your remit. You can talk about it, but not change the card. Don't try with another tool."
      );
    case "ferramenta_nao_classificada":
      return "this capability hasn't been enabled for use with deals yet.";
    case "indisponivel":
      return "I couldn't confirm which pipeline this deal belongs to right now. Try again in a moment.";
  }
}
