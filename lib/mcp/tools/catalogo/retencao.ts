/**
 * Capacidades de RETENÇÃO — o pacote "Não perder o cliente".
 *
 * Este é o pacote do invariante 4 da doutrina (`docs/doctrine/sistema-vivo.md`):
 * nenhuma demanda aberta pode ficar sem próximo passo definido e visível. Até
 * esta wave ele estava VAZIO — a máquina de retorno existia, rodava e era
 * invisível para o agente que o dono da clínica configura na tela. Um agente que
 * não consegue marcar um retorno não consegue cumprir a missão do sistema.
 *
 * As duas saídas do invariante estão aqui: marcar o próximo passo (agendar,
 * cancelar, listar retorno) e registrar o desfecho (encerrar a demanda). Sem a
 * segunda, o anti-morte fica pela metade e o radar enche de negócio que já acabou.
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
 *
 * ⚠️ "FOLLOW-UP" NÃO APARECE NO TEXTO DO HUMANO. Para o dono da clínica isso se
 * chama RETORNO ou acompanhamento — o gate mecânico
 * (`tests/unit/catalogo-tools-leigo-friendly.test.ts`) reprova o jargão, e a
 * palavra continua existindo só no `name`, que é contrato de wire.
 */
import { declararTools } from "./tipos";

export const TOOLS_RETENCAO = declararTools([
  {
    name: "crm_schedule_followup",
    category: "write",
    rotulo: "Schedule a follow-up for the client",
    explicacao:
      "Sets a time for the agent to talk to the client again, so the conversation doesn't die without a reply.",
    oQueToca: "Follow-ups",
    // `atencao` e não `critico`: agendar não fala com ninguém agora. O envio no
    // horário combinado passa pelos mesmos portões de sempre, e o humano vê o
    // retorno na fila e no Radar, com botão de cancelar. É reversível pela tela —
    // que é exatamente a definição deste nível.
    risco: "atencao",
    pacotes: ["reter"],
  },
  {
    name: "crm_enroll_followup_flow",
    category: "write",
    rotulo: "Iniciar um acompanhamento configurado",
    explicacao:
      "Puts the customer into a follow-up already built on the screen, which decides when to talk, what to say and when to stop.",
    oQueToca: "Follow-ups",
    // Mesmo nível de `crm_schedule_followup`, e pelo mesmo motivo: inscrever não
    // fala com ninguém agora. Cada envio do fluxo passa pelos portões de sempre,
    // e o acompanhamento aparece na fila com botão de cancelar.
    risco: "atencao",
    pacotes: ["reter"],
  },
  {
    name: "crm_cancel_followup",
    category: "write",
    rotulo: "Cancel a scheduled follow-up",
    explicacao:
      "Cancels a follow-up that hasn't happened yet, so the agent doesn't keep insisting with someone who already replied.",
    oQueToca: "Follow-ups",
    risco: "atencao",
    pacotes: ["reter"],
  },
  {
    name: "crm_list_followups",
    category: "read",
    rotulo: "View a client's follow-ups",
    explicacao:
      "Shows the follow-ups agreed with the client: what's scheduled, what already happened, and what was canceled.",
    oQueToca: "Follow-ups",
    risco: "seguro",
    pacotes: ["reter"],
  },
  {
    name: "crm_list_at_risk_leads",
    category: "read",
    rotulo: "View who's gone cold and who has no next step",
    explicacao:
      "Lists open opportunities past their deadline with no movement, from most critical to least urgent — along with people who are waiting with nothing scheduled to happen.",
    oQueToca: "Risk radar",
    risco: "seguro",
    pacotes: ["reter"],
  },
  {
    name: "crm_close_demand",
    category: "write",
    rotulo: "Close the deal as won or lost",
    explicacao:
      "Closes the opportunity by stating whether it was won or lost and why, so what's already over stops being chased.",
    oQueToca: "Sales pipeline",
    // `critico` porque encerrar é o desfecho: o negócio sai do quadro, some do
    // radar e das cobranças, e voltar atrás é trabalho manual. Nunca entra ligado
    // por pacote — exige marcação explícita de quem configura.
    risco: "critico",
    pacotes: ["reter"],
  },
  {
    name: "crm_propose_reactivation",
    category: "write",
    rotulo: "Suggest resuming contact with whoever went quiet",
    explicacao:
      "Creates a suggestion to resume contact with a client who went cold, for a person to approve before anything is sent.",
    oQueToca: "Risk radar",
    // Escreve uma SUGESTÃO que uma pessoa decide — nada sai para o cliente por
    // conta dela. É `atencao`, e o `critico` mora na aprovação humana.
    risco: "atencao",
    pacotes: ["reter"],
  },
  {
    // Fica em "reter" e não em "evoluir" de propósito: o pacote "Aprender e
    // evoluir" já cabe no teto só com as 27 vagas que tem, e uma capacidade a
    // mais nele tiraria todas as jornadas da lista de "cabem depois do agente
    // nascer". O pacote "reter" já não cabe no teto, então a conta dos demais não muda.
    name: "crm_get_prospecting_site_audit",
    category: "read",
    rotulo: "Check the company's website analysis",
    explicacao:
      "The agent can check what the system found on the prospected company's website (whether it has one, whether it is offline, its problems) at any point in the conversation.",
    oQueToca: "Company website analysis",
    risco: "seguro",
    pacotes: ["reter"],
  },
]);
