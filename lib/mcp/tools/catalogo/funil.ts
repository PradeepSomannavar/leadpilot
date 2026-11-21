/** Capacidades de FUNIL — oportunidades de venda e as etapas por onde passam. */
import { declararTools } from "./tipos";

export const TOOLS_FUNIL = declararTools([
  {
    name: "crm_list_leads",
    category: "read",
    rotulo: "List deals in the sales funnel",
    explicacao:
      "Lists a sales funnel's opportunities, with the step each one is in and who's responsible for it.",
    oQueToca: "Sales funnel",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_get_lead",
    category: "read",
    rotulo: "View a deal",
    explicacao:
      "Opens a sales opportunity's details: current step, owner, labels, and deal value.",
    oQueToca: "Sales funnel",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_list_pipelines",
    category: "read",
    rotulo: "List sales funnels",
    explicacao:
      "Shows the existing sales funnels and their steps, so the agent knows where to put an opportunity.",
    oQueToca: "Sales funnel",
    risco: "seguro",
    pacotes: ["vender", "organizar"],
  },
  {
    name: "crm_get_pipeline_forecast",
    category: "read",
    rotulo: "See the sales forecast",
    explicacao:
      "Shows how much should come in and when: open deals by currency and by month, with the win probability each step has — and with the one-time value (setup) and the new recurrence (monthly fee) in SEPARATE parts, never added together. Separately, what doesn't have a date or a probability set yet.",
    oQueToca: "Sales funnel",
    risco: "seguro",
    // Leitura GERENCIAL (quanto entra e quando), não passo de venda:
    pacotes: ["organizar"],
  },
  {
    name: "crm_create_lead",
    category: "write",
    rotulo: "Create a deal in the sales funnel",
    explicacao:
      "Registers a new sales opportunity in the sales funnel, so the interest the client showed isn't lost.",
    oQueToca: "Sales funnel",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_update_lead",
    category: "write",
    rotulo: "Update a deal",
    explicacao:
      "Changes data on a sales opportunity: deal value, owner, and information gathered in the conversation.",
    oQueToca: "Sales funnel",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_move_lead_stage",
    category: "write",
    rotulo: "Move a deal between steps",
    explicacao:
      "Moves the opportunity to another sales funnel step, recording the deal's progress or its loss.",
    oQueToca: "Sales funnel",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_retomar_lead",
    category: "write",
    rotulo: "Reopen a closed deal as new",
    explicacao:
      "Opens a new attempt for a lost or won deal, in the same sales funnel and with the same contact, without changing the original deal.",
    oQueToca: "Sales funnel",
    risco: "atencao",
    // "reter", como `crm_propose_reactivation`: é o cliente que voltou depois
    // de uma perda.
    pacotes: ["reter"],
  },
  {
    name: "crm_propose_lead_fields_from_document",
    category: "write",
    rotulo: "Propose data from a document for the card",
    explicacao:
      "Pulls out, from a document the agent read (voucher, ticket, policy), the values for the deal card's fields as PROPOSALS — nothing is saved without a person confirming field by field, with the document excerpt in view.",
    oQueToca: "Sales funnel",
    risco: "atencao",
    // Pós-venda (o funil "Experiência do Cliente" da issue): quem atende depois
    // da compra é o agente de retenção, não o de aquisição — em "vender" ela …
    pacotes: ["reter"],
  },
]);
