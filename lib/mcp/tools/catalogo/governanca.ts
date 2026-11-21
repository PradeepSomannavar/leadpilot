/**
 * Capacidades de GOVERNANCA — fila, direcionamento, marcadores e a passagem
 * do atendimento automatico para uma pessoa.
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

export const TOOLS_GOVERNANCA = declararTools([
  {
    name: "crm_get_queue_status",
    category: "read",
    rotulo: "View the support queue",
    explicacao:
      "Shows how many people are waiting for support right now and for how long, to prioritize whoever's been waiting longest.",
    oQueToca: "Support",
    risco: "seguro",
    pacotes: ["atender", "escalar"],
  },
  {
    name: "crm_assign_conversation",
    category: "write",
    rotulo: "Route conversation to someone",
    explicacao:
      "Hands the conversation to an agent, transfers it to another person, or returns the client to the waiting queue.",
    oQueToca: "Support",
    risco: "atencao",
    pacotes: ["escalar", "atender"],
  },
  {
    name: "crm_manage_tags",
    category: "write",
    rotulo: "Apply labels",
    explicacao:
      "Adds or removes labels on a conversation, client, or opportunity, to organize and filter the operation later.",
    oQueToca: "Operation organization",
    risco: "atencao",
    pacotes: ["organizar", "atender"],
  },
  {
    name: "crm_set_conversation_sector",
    category: "write",
    rotulo: "Put the conversation in the department",
    explicacao:
      "Classifies the conversation into a support department (finance, international travel, front desk), so it's distributed to whoever handles that department. It doesn't change the owner and doesn't overwrite the department a person chose.",
    oQueToca: "Service sectors",
    risco: "atencao",
    pacotes: ["atender", "escalar"],
    // Módulo opcional (doc 213): sem setores na instalação, a capacidade não é
    // oferecida a ninguém — nem ao agente, nem a um cliente MCP externo.
    modulo: "setores",
  },
  {
    name: "crm_request_human_handoff",
    category: "handoff",
    rotulo: "Call a human agent",
    // A promessa "entregando um resumo do que já aconteceu" foi FALSA por meses:
    // a tool fixava `reason: "requested_human"` e descartava todo o resto. O
    // texto se mantém porque agora ela é verdade — quem a torna verdade é
    // `lib/mcp/tools/handoff.ts` (os campos `o_que_tentei`/`cliente_quer`) mais
    // o briefing que `triggerHandoff` monta do checkpoint durável. Para conferir
    // sem acreditar neste comentário:
    //   grep -n "declarado" lib/mcp/tools/handoff.ts lib/ai/handoff/orchestrator.ts
    explicacao:
      "Interrupts automatic support and calls a person, handing over a summary of what's already happened in the conversation.",
    oQueToca: "Support",
    risco: "atencao",
    pacotes: ["escalar"],
  },
]);
