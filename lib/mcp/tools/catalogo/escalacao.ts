/**
 * Capacidades de ESCALAÇÃO — o ciclo completo entre o agente e uma pessoa.
 *
 * O pacote nasceu com UMA capacidade: chamar um atendente. Depois disso o agente
 * ficava cego — não listava chamados, não lia o que a pessoa decidiu, não sabia
 * se o caso foi resolvido, não conseguia retomar. E também não enxergava quem
 * estava disponível, então escalava para uma fila que podia não ter ninguém.
 * Na prática ele jogava o problema por cima do muro e sumia.
 *
 * As seis capacidades abaixo fecham as duas direções: o agente participa do
 * atendimento humano em vez de terminar nele.
 *
 * ESTE ARQUIVO FALA COM O HUMANO que configura o agente — `rotulo`,
 * `explicacao` e `oQueToca`. O texto que vai ao MODELO é a `description` do
 * HANDLER (`lib/mcp/tools/<dominio>.ts`), e ela NÃO tem cópia aqui: até
 * 2026-08-07 tinha, ninguém lia essa cópia, e 48 das 51 divergiam do que o
 * modelo realmente recebia. O campo foi removido em vez de sincronizado —
 * duplicata que ninguém lê não é documentação, é armadilha: um script de
 * medição de vazamento chegou a montar o prompt com o texto errado, sob um
 * comentário dizendo "a ferramenta como o modelo a vê".
 * Ver `docs/handoffs/BRIEFING-ia-360.md` §4.
 */
import { declararTools } from "./tipos";

export const TOOLS_ESCALACAO = declararTools([
  {
    name: "crm_list_available_attendants",
    category: "read",
    rotulo: "View who can take over now",
    explicacao:
      "Shows which team members are handling support right now, how many conversations each one already has, and who still has room for one more.",
    oQueToca: "Support team",
    risco: "seguro",
    pacotes: ["escalar", "atender"],
  },
  {
    name: "crm_list_human_cases",
    category: "read",
    rotulo: "View open tickets",
    explicacao:
      "Lists the matters already handed off to a person to resolve, with the status of each one, so the agent doesn't ask for the same thing twice.",
    oQueToca: "Tickets for a person",
    risco: "seguro",
    pacotes: ["escalar"],
  },
  {
    name: "crm_get_human_case",
    category: "read",
    rotulo: "Read a ticket and what the person decided",
    explicacao:
      "Opens a ticket and shows everything that happened on it, including the decision the person made and the text they wrote when deciding.",
    oQueToca: "Tickets for a person",
    risco: "seguro",
    pacotes: ["escalar"],
  },
  {
    name: "crm_add_case_note",
    category: "write",
    rotulo: "Record what happened on a ticket",
    explicacao:
      "Records on the ticket what changed since it was opened, so whoever handles it doesn't have to start from scratch.",
    oQueToca: "Tickets for a person",
    risco: "atencao",
    pacotes: ["escalar"],
  },
  {
    name: "crm_close_human_case",
    category: "write",
    rotulo: "Close a ticket with the outcome",
    explicacao:
      "Closes a ticket recording how it ended, so it stops taking up space in the support queue. It can't be reopened from here.",
    oQueToca: "Tickets for a person",
    risco: "critico",
    pacotes: ["escalar"],
  },
  {
    name: "crm_resume_ai_attendance",
    category: "write",
    rotulo: "Resume automatic support",
    explicacao:
      "Returns the conversation to automatic support after a person has handled it, carrying along what was agreed with the client. Only a person can trigger this.",
    oQueToca: "Support",
    risco: "critico",
    pacotes: ["escalar"],
  },
]);
