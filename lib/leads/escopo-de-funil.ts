/** EM QUE FUNIS ESTE AGENTE PODE MEXER (spec 17 passo 3). */

/** Nenhum funil marcado. Vazio significa NENHUM, nunca "todos". */
export const ESCOPO_VAZIO: readonly string[] = [];

/** ONDE ESTÁ O FUNIL, para cada ferramenta que ESCREVE. */
export type AlvoDeFunil =
  /** O modelo informa `pipeline_id` direto no argumento. */
  | "pipeline_no_argumento"
  /** O modelo informa `lead_id`; o funil sai do lead (uma consulta). */
  | "funil_vem_do_lead"
  /** `target_kind`/`target_id`: só conta quando o alvo é um lead. */
  | "alvo_polimorfico"
  /**
   * O modelo informa `contact_id`; o funil sai do NEGÓCIO ABERTO daquele contato.
   *
   * Existe porque a agenda opera por CONTATO — quem é atendido — e não por lead:
   * `crm_book_appointment` tem `contact_id` obrigatório e nenhum `lead_id`. Sem
   * este alvo, ela só poderia ser `sem_funil`, e o escopo não valeria para ela em
   * caso nenhum.
   */
  | "funil_vem_do_contato"
  /**
   * Não toca funil nenhum. Declarado — e não ausente — porque "não se aplica" e
   * "ninguém decidiu" precisam ser distinguíveis: a segunda é bloqueada.
   */
  | "sem_funil";

export const ALVO_DE_FUNIL: Record<string, AlvoDeFunil> = {
  // ---- escrevem em crm_leads: o coração do escopo ----
  crm_create_lead: "pipeline_no_argumento",
  crm_update_lead: "funil_vem_do_lead",
  crm_move_lead_stage: "funil_vem_do_lead",
  // Encerrar é a escrita de MAIOR dano do inventário e não aparece na frase
  // "mover card":
  crm_close_demand: "funil_vem_do_lead",
  crm_manage_tags: "alvo_polimorfico",
  // Não muda o card, mas pendura uma decisão humana nele — encher o funil da
  // Andrea de sugestões da IA é ocupar a atenção de quem cuida dele.
  crm_propose_reactivation: "funil_vem_do_lead",
  // Propõe campos do CARD de um negócio lido num documento (#3316):
  crm_propose_lead_fields_from_document: "funil_vem_do_lead",
  // Recebe lead_id direto — mesmo alvo de crm_update_lead: o funil sai do
  // negócio informado, uma consulta.
  crm_draft_proposal: "funil_vem_do_lead",
  // Cria o negócio NOVO no MESMO funil da origem (issue #1538): o `stage_id`
  // opcional é recusado se for de outro funil, então o alvo é o funil do lead.
  crm_retomar_lead: "funil_vem_do_lead",

  // ---- tocam o lead de lado: RETORNO INTERNO, não estado do card ----
  // ⚠️ Este comentário dizia "agenda", e a palavra passou a apontar para a coisa …
  crm_schedule_followup: "funil_vem_do_lead",
  crm_cancel_followup: "funil_vem_do_lead",
  // Inscrever num fluxo é da mesma família (retorno interno, não estado do
  // card), mas recebe `contact_id` OBRIGATÓRIO e nenhum `lead_id` — como a …
  crm_enroll_followup_flow: "funil_vem_do_contato",

  // ---- agenda: DECLARADAS `sem_funil`, e a declaração é o ponto ----
  crm_book_appointment: "funil_vem_do_contato",
  // Consulta E marca numa chamada só (issue #831): o `contact_id` é OBRIGATÓRIO
  // como no marcar puro (DECISÃO 27), então o alvo resolve de verdade.
  crm_find_and_book_appointment: "funil_vem_do_contato",
  crm_reschedule_appointment: "sem_funil",
  crm_cancel_appointment: "sem_funil",
  // Mesmo argumento das duas acima, e pela mesma razão: operam por
  // `appointment_id` e nunca recebem `lead_id`.
  crm_confirm_appointment: "sem_funil",
  crm_set_appointment_outcome: "sem_funil",

  // ---- não têm funil, e isso é declarado ----
  crm_send_whatsapp_message: "sem_funil",
  // #4129 — envia o DOCUMENTO da empresa na conversa; não lê nem move negócio,
  // e o material é catálogo da organização. Mesmo alvo da irmã acima.
  crm_send_material: "sem_funil",
  // O Status do WhatsApp não toca negócio nenhum: é publicação de mídia no
  // canal.
  crm_publish_whatsapp_status: "sem_funil",
  // Abre conversa nova (contato pode nem ter negócio ainda) e manda a primeira
  // mensagem — não recebe `lead_id` nem `pipeline_id`.
  crm_start_conversation_and_send: "sem_funil",
  crm_add_case_note: "sem_funil",
  crm_close_human_case: "sem_funil",
  crm_assign_conversation: "sem_funil",
  // #3881: escolhe a FILA da conversa (`sector_id`), não o negócio.
  crm_set_conversation_sector: "sem_funil",
  crm_resume_ai_attendance: "sem_funil",
  crm_save_org_memory: "sem_funil",
  crm_propose_contact_field: "sem_funil",
  // Rascunho sugerido por integração (#1611): opera por `conversation_id`,
  // nunca `lead_id`, e não mexe em estado de funil nenhum.
  crm_create_conversation_draft: "sem_funil",
  // Configuração da casa. Já não é alcançável pelo agente (papel acima do dele);
  crm_create_stage: "sem_funil",
  crm_update_stage: "sem_funil",
  crm_archive_stage: "sem_funil",
  crm_create_webhook_source: "sem_funil",
  crm_set_webhook_source_active: "sem_funil",
  crm_set_automation_rule_active: "sem_funil",
};

/**
 * Os TRÊS desfechos de resolver o negócio de um contato — e o terceiro é o que
 * quase passou batido.
 */
export type ResolucaoDeContato =
  | { tipo: "lead"; leadId: string }
  /** Contato sem negócio aberto — o paciente novo, que é o caso mais comum. */
  | { tipo: "sem_lead" }
  /** Mais de um negócio aberto: não dá para dizer em qual funil isto conta. */
  | { tipo: "ambiguo"; quantos: number };

export type VereditoDoEscopo =
  | { permitido: true }
  /** O funil existe e não está marcado: restrição DELIBERADA de quem configurou. */
  | { permitido: false; motivo: "funil_fora_do_escopo"; pipelineId: string }
  /** Nenhum funil marcado: acidente de CONFIGURAÇÃO, não decisão sobre este card. */
  | { permitido: false; motivo: "escopo_vazio" }
  /** Escrita nova que ninguém classificou. Recusa por vacuidade. */
  | { permitido: false; motivo: "ferramenta_nao_classificada"; ferramenta: string }
  /** Não deu para descobrir o funil. **Não é recusa de escopo** — ver abaixo. */
  | { permitido: false; motivo: "indisponivel"; detalhe?: string };

/** A pergunta central. */
export function podeOperarNoFunil(
  escopo: readonly string[] | null | undefined,
  pipelineId: string | null | undefined,
): VereditoDoEscopo {
  const marcados = escopo ?? ESCOPO_VAZIO;
  if (marcados.length === 0) return { permitido: false, motivo: "escopo_vazio" };
  if (!pipelineId) {
    // Sem saber o funil não há como autorizar — mas isto é falta de INFORMAÇÃO,
    // não veredito sobre o card. Ver `indisponivel` abaixo.
    return { permitido: false, motivo: "indisponivel", detalhe: "target pipeline not resolved" };
  }
  return marcados.includes(pipelineId)
    ? { permitido: true }
    : { permitido: false, motivo: "funil_fora_do_escopo", pipelineId };
}

/** O veredito para uma CHAMADA de ferramenta. */
export async function podeChamarFerramenta(entrada: {
  ferramenta: string;
  argumentos: Record<string, unknown>;
  escopo: readonly string[] | null | undefined;
  ehEscrita: boolean;
  resolvePipelineDoLead: (leadId: string) => Promise<string | null>;
  /**
   * Só é chamado por `funil_vem_do_contato`. Opcional para não obrigar os
   * chamadores que não têm ferramenta desse alvo a inventar uma implementação …
   */
  resolveLeadDoContato?: (contactId: string) => Promise<ResolucaoDeContato>;
}): Promise<VereditoDoEscopo> {
  // Leitura não é escopada por funil — decisão declarada na spec 17 §5, com a
  // consequência escrita:
  if (!entrada.ehEscrita) return { permitido: true };

  const alvo = ALVO_DE_FUNIL[entrada.ferramenta];
  if (alvo === undefined) {
    // VACUIDADE: escrita que ninguém classificou é recusada. O contrário —
    // liberar o desconhecido — faria toda ferramenta nova nascer fora do gate …
    return {
      permitido: false,
      motivo: "ferramenta_nao_classificada",
      ferramenta: entrada.ferramenta,
    };
  }

  // ⚠️ SWITCH EXAUSTIVO, E O `never` NO DEFAULT É O PONTO DESTE BLOCO.
  switch (alvo) {
    case "sem_funil":
      return { permitido: true };

    case "pipeline_no_argumento": {
      const p = entrada.argumentos.pipeline_id;
      return podeOperarNoFunil(entrada.escopo, typeof p === "string" ? p : null);
    }

    case "alvo_polimorfico": {
      // `crm_manage_tags` marca conversa, contato OU lead. Só o terceiro tem funil.
      if (entrada.argumentos.target_kind !== "lead") return { permitido: true };
      const id = entrada.argumentos.target_id;
      if (typeof id !== "string") {
        return { permitido: false, motivo: "indisponivel", detalhe: "target_id ausente" };
      }
      return resolverPeloLead(entrada, id);
    }

    case "funil_vem_do_lead": {
      const leadId = entrada.argumentos.lead_id;
      if (typeof leadId !== "string") {
        // A ferramenta aceita alvo por contato (é o caso do follow-up).
        return { permitido: true };
      }
      return resolverPeloLead(entrada, leadId);
    }

    case "funil_vem_do_contato": {
      const contactId = entrada.argumentos.contact_id;
      if (typeof contactId !== "string") {
        return { permitido: false, motivo: "indisponivel", detalhe: "contact_id ausente" };
      }
      if (!entrada.resolveLeadDoContato) {
        // Falha FECHADA: chamador sem o resolvedor não vira liberação.
        return { permitido: false, motivo: "indisponivel", detalhe: "resolvedor de contato ausente" };
      }

      let r: ResolucaoDeContato;
      try {
        r = await entrada.resolveLeadDoContato(contactId);
      } catch (e) {
        return {
          permitido: false,
          motivo: "indisponivel",
          detalhe: e instanceof Error ? e.message.slice(0, 120) : "failed to resolve the contact",
        };
      }

      // O escopo de funil responde "este agente pode operar NESTE funil?".
      if (r.tipo === "sem_lead") return { permitido: true };

      // Mais de um negócio aberto: não dá para dizer em qual funil o compromisso
      // conta, e um deles pode estar fora do escopo.
      if (r.tipo === "ambiguo") {
        return {
          permitido: false,
          motivo: "indisponivel",
          detalhe: `contact with ${r.quantos} open deals: confirm which before marking`,
        };
      }

      return resolverPeloLead(entrada, r.leadId);
    }

    default: {
      // O compilador já garantiu que isto é inalcançável em TypeScript. O ramo
      // existe para o RUNTIME:
      const naoTratado: never = alvo;
      return {
        permitido: false,
        motivo: "ferramenta_nao_classificada",
        ferramenta: `${entrada.ferramenta} (target not handled: ${String(naoTratado)})`,
      };
    }
  }
}

async function resolverPeloLead(
  entrada: {
    escopo: readonly string[] | null | undefined;
    resolvePipelineDoLead: (leadId: string) => Promise<string | null>;
  },
  leadId: string,
): Promise<VereditoDoEscopo> {
  let pipelineId: string | null;
  try {
    pipelineId = await entrada.resolvePipelineDoLead(leadId);
  } catch (e) {
    return {
      permitido: false,
      motivo: "indisponivel",
      detalhe: e instanceof Error ? e.message.slice(0, 120) : "failed to resolve the pipeline",
    };
  }
  // `null` aqui é "o lead não existe (ou não é desta organização)". Não é
  // veredito de escopo: quem responde isso é o handler, com 404.
  if (pipelineId === null) {
    return { permitido: false, motivo: "indisponivel", detalhe: "lead not found" };
  }
  return podeOperarNoFunil(entrada.escopo, pipelineId);
}

/** O que o MODELO lê quando é recusado. */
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
