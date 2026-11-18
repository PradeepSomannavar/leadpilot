/**
 * Capacidades de COMÉRCIO e PRIVACIDADE — o que o cliente comprou, o que existe
 * à venda, e quem pediu para sair.
 *
 * Ver `docs/handoffs/BRIEFING-ia-360.md` §4 para o contrato dos campos.
 */
import { declararTools } from "./tipos";

export const TOOLS_COMERCIO = declararTools([
  {
    name: "crm_list_contact_orders",
    category: "read",
    rotulo: "View the client's purchases",
    explicacao:
      "Shows what this client has already bought, how much they paid, and how the delivery is going, so the assistant doesn't promise a deadline blindly or repeat an offer that's already been accepted.",
    oQueToca: "Client's purchases",
    risco: "seguro",
    pacotes: ["vender", "atender"],
  },
  {
    name: "crm_search_products",
    category: "read",
    rotulo: "Search for a product in the store",
    explicacao:
      "Looks up a product in the store catalog and returns the exact price and what's available, so the assistant replies with the registered value instead of estimating.",
    oQueToca: "Store catalog",
    risco: "seguro",
    pacotes: ["vender", "atender"],
  },
  {
    name: "crm_draft_proposal",
    category: "write",
    rotulo: "Rascunhar proposta comercial",
    explicacao:
      "Creates a proposal draft from what was agreed in the conversation — a person always reviews and sends it afterwards, and can edit it before sending.",
    oQueToca: "Commercial proposals",
    risco: "atencao",
    pacotes: ["vender"],
    capacidade: "propostas",
  },
  {
    name: "crm_preparar_proposta",
    category: "read",
    rotulo: "Prepare the proposal with the customer",
    explicacao:
      "Shows the company's proposal templates, says what to ask the customer before drafting and lists the fields the chosen template requires, so the proposal comes out complete.",
    oQueToca: "Commercial proposals",
    risco: "seguro",
    pacotes: ["vender"],
    capacidade: "propostas",
  },
  {
    name: "crm_list_privacy_requests",
    category: "read",
    rotulo: "View privacy requests",
    explicacao:
      "Shows who asked to export or delete their own data and what the deadline is, so the assistant stops following up with whoever asked to leave.",
    oQueToca: "Privacy and client data",
    risco: "seguro",
    pacotes: ["organizar", "atender"],
  },
]);
