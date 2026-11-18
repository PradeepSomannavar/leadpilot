/**
 * Capacidades de FUNIL — oportunidades de venda e as etapas por onde passam.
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

export const TOOLS_FUNIL = declararTools([
  {
    name: "crm_list_leads",
    category: "read",
    rotulo: "List deals in the pipeline",
    explicacao:
      "Lists a pipeline's sales opportunities, with the stage each one is in and who's responsible for it.",
    oQueToca: "Sales pipeline",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_get_lead",
    category: "read",
    rotulo: "View a deal",
    explicacao:
      "Opens a sales opportunity's details: current stage, owner, tags, and deal value.",
    oQueToca: "Sales pipeline",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_list_pipelines",
    category: "read",
    rotulo: "List pipelines",
    explicacao:
      "Shows the existing sales pipelines and their stages, so the agent knows where to put an opportunity.",
    oQueToca: "Sales pipeline",
    risco: "seguro",
    pacotes: ["vender", "organizar"],
  },
  {
    name: "crm_get_pipeline_forecast",
    category: "read",
    rotulo: "Ver a previsão do funil",
    explicacao:
      "Mostra quanto deve entrar e quando: os negócios abertos por moeda e por mês, com a chance de fechamento que cada etapa tem — e com o valor único (setup) e a recorrência nova (mensalidade) em parcelas SEPARADAS, nunca somadas. À parte, o que ainda não tem data nem chance definida.",
    oQueToca: "Sales pipeline",
    risco: "seguro",
    // Leitura GERENCIAL (quanto entra e quando), não passo de venda: o agente
    // que atende não precisa dela para mover o cliente, e no pacote padrão do
    // onboarding ela ocupava a vaga que deixa uma segunda jornada caber no teto
    // (tests/unit/pacote-reserva-vaga-da-critica.test.ts).
    pacotes: ["organizar"],
  },
  {
    name: "crm_create_lead",
    category: "write",
    rotulo: "Create a deal in the pipeline",
    explicacao:
      "Registers a new sales opportunity in the pipeline, so the interest the client showed isn't lost.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_update_lead",
    category: "write",
    rotulo: "Update a deal",
    explicacao:
      "Changes data on a sales opportunity: deal value, owner, and information gathered in the conversation.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_move_lead_stage",
    category: "write",
    rotulo: "Move a deal between stages",
    explicacao:
      "Moves the opportunity to another pipeline stage, recording the deal's progress or its loss.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_retomar_lead",
    category: "write",
    rotulo: "Retomar negócio encerrado como novo",
    explicacao:
      "Abre uma nova tentativa para um negócio perdido ou ganho, no mesmo funil e com o mesmo contato, sem alterar o negócio original.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    // "reter", como `crm_propose_reactivation`: é o cliente que voltou depois
    // de uma perda. Em "vender" ela entraria no agente que nasce no onboarding
    // e estouraria o teto dos outros pacotes (pacote-reserva-vaga-da-critica).
    pacotes: ["reter"],
  },
  {
    name: "crm_propose_lead_fields_from_document",
    category: "write",
    rotulo: "Propor dados de um documento para o card",
    explicacao:
      "Separa, de um documento que o agente leu (voucher, bilhete, apólice), os valores dos campos do card do negócio como PROPOSTAS — nada é gravado sem que uma pessoa confirme campo a campo, com o trecho do documento à vista.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    // Pós-venda (o funil "Experiência do Cliente" da issue): quem atende depois
    // da compra é o agente de retenção, não o de aquisição — em "vender" ela
    // entraria no agente que nasce no onboarding (pacote-reserva-vaga-da-critica).
    pacotes: ["reter"],
  },
]);
