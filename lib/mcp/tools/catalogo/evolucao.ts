/** Capacidades de EVOLUCAO — o que a empresa ja sabe e o que o agente aprende. */
import { declararTools } from "./tipos";

export const TOOLS_EVOLUCAO = declararTools([
  {
    name: "crm_search_knowledge",
    category: "read",
    rotulo: "Check what the company already knows",
    explicacao:
      "Searches for the answer in the materials you registered, so the assistant replies with your company's information instead of making it up.",
    oQueToca: "Knowledge base",
    risco: "seguro",
    pacotes: ["evoluir", "atender"],
  },
  {
    name: "crm_list_knowledge_sources",
    category: "read",
    rotulo: "View registered materials",
    explicacao:
      "Shows which materials are in the company's collection and whether they were processed, to find out if content is missing or something failed.",
    oQueToca: "Knowledge base",
    risco: "seguro",
    pacotes: ["evoluir"],
  },
  {
    name: "crm_list_improvement_proposals",
    category: "read",
    rotulo: "View improvement suggestions",
    explicacao:
      "Shows the improvements the system suggested based on support interactions, with the reason for each one. Approving is still your decision.",
    oQueToca: "Assistant learning",
    risco: "seguro",
    pacotes: ["evoluir"],
  },
  {
    name: "crm_get_org_memory",
    category: "read",
    rotulo: "Check the company's rules",
    explicacao:
      "Reads the policies and agreements that apply to every conversation, so the assistant follows the house rule instead of making one up. An expired note doesn't come back — the assistant doesn't repeat last week's schedule.",
    oQueToca: "Company rules",
    risco: "seguro",
    pacotes: ["evoluir", "atender"],
  },
  {
    name: "crm_save_org_memory",
    category: "write",
    rotulo: "Write down a learned rule",
    explicacao:
      "Stores a learning that applies to all conversations, marked as written by the assistant so you can tell it apart from what you noted. It can have a deadline: a note with an expiry date stops being read on its own after it.",
    oQueToca: "Company rules",
    risco: "atencao",
    pacotes: ["evoluir"],
  },
]);
