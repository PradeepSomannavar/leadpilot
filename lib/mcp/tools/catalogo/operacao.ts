/**
 * Capacidades de ORGANIZAR A OPERAÇÃO — a casa onde o atendimento acontece:
 * etapas do funil, marcadores, respostas prontas, entradas automáticas de
 * contatos, regras automáticas e time.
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
 * ⚠️ SOBRE O RISCO `critico` DESTE ARQUIVO. O gate mecânico
 * (`tests/unit/catalogo-tools-leigo-friendly.test.ts`) só sabe conferir que uma
 * tool de leitura não se anuncia perigosa e que uma de escrita não se anuncia
 * inofensiva — ele **não** distingue `atencao` de `critico`. A régua usada aqui é
 * uma pergunta só: **o efeito acontece quando ninguém está olhando?**
 *   - Renomear ou reordenar etapa muda o que o usuário vê na hora e ele desfaz
 *     na tela → `atencao`.
 *   - Ligar/desligar regra automática e ligar/desligar entrada automática mudam
 *     o COMPORTAMENTO DO SISTEMA para todos os eventos futuros, sem ninguém
 *     assistindo, e o efeito sai da empresa (mensagem ao cliente, dado para
 *     fora) → `critico`.
 *   - Arquivar etapa mexe em onde os negócios estão parados → `critico`.
 * Errar para baixo aqui dá ao agente poder que o humano não sabe que concedeu,
 * porque `critico` é exatamente o que `entraPorPacote()` recusa ligar sozinho.
 *
 * ⚠️ AS SEIS ESCRITAS DESTE ARQUIVO SÃO `apenasHumano`, E ISSO É PARIDADE, NÃO
 * TIMIDEZ. A régua do épico para o papel de uma capacidade é o que a ROTA HTTP
 * equivalente exige (ver `tests/unit/capacidade-alcancavel-pelo-agente.test.ts`).
 * As três rotas que estas tools espelham — `pipelines/[id]/stages`,
 * `webhook-sources` e `automation-rules` — exigem `manager`, todas: **nem um
 * atendente humano configura a operação pela tela**. Onde a rota pede `agent` e
 * a tool pedia `manager` havia divergência e ela foi corrigida (`bddeeb6`); aqui
 * não há divergência nenhuma, e baixar para `agent` daria à IA um poder que o
 * produto não dá a uma pessoa com o mesmo papel.
 *
 * A consequência é honesta e tem que ser dita na tela, que é para isso que o
 * campo serve: no pacote "Organizar a operação", o agente **lê tudo e muda
 * nada**. As dez leituras são o que ele de fato ganhou — explicar a operação,
 * diagnosticar a entrada que parou de receber, mostrar a automação que falhou,
 * parar de inventar marcador. As escritas ficam com quem já as tinha.
 *
 * ⚠️ SEM JARGÃO, e a lista proibida do gate inclui "webhook", "pipeline",
 * "stage", "tag" e "lead". Os nomes escolhidos: **funil**, **etapa**,
 * **marcador**, **oportunidade** e **entrada automática de contatos** — este
 * último em lugar de "aviso automático" porque a peça não avisa ninguém, ela
 * RECEBE gente de fora, e um rótulo que descreve errado confunde mais que um
 * termo técnico.
 */
import { declararTools } from "./tipos";

export const TOOLS_OPERACAO = declararTools([
  // ---- funil e etapas ----
  {
    name: "crm_list_stages",
    category: "read",
    rotulo: "View the stages of a pipeline",
    explicacao:
      "Mostra as colunas de um funil na ordem em que aparecem no quadro, com a chance de fechamento e a janela de esfriando de cada uma, para o agente saber onde pode colocar cada negócio e quanto tempo sem movimento ainda é normal.",
    oQueToca: "Sales pipeline",
    risco: "seguro",
    pacotes: ["organizar", "vender"],
  },
  {
    name: "crm_create_stage",
    category: "write",
    rotulo: "Create a pipeline stage",
    explicacao:
      "Adds a new column at the end of the pipeline, when the company's way of working has a step that isn't on the board yet.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    pacotes: ["organizar"],
    apenasHumano: true,
  },
  {
    name: "crm_update_stage",
    category: "write",
    rotulo: "Rename or reorder a stage",
    explicacao:
      "Troca o nome de uma coluna do funil, muda o lugar dela na ordem, define em qual delas o negócio é dado como fechado ou perdido, ajusta a chance de fechamento que a previsão do funil usa e define há quanto tempo sem movimento a etapa é considerada esfriando.",
    oQueToca: "Sales pipeline",
    risco: "atencao",
    pacotes: ["organizar"],
    apenasHumano: true,
  },
  {
    name: "crm_archive_stage",
    category: "write",
    rotulo: "Archive a pipeline stage",
    explicacao:
      "Removes a column from the board and moves the deals that were in it to another column you choose. The history stays saved.",
    oQueToca: "Sales pipeline",
    risco: "critico",
    pacotes: ["organizar"],
    apenasHumano: true,
  },

  // ---- marcadores ----
  {
    name: "crm_list_tags",
    category: "read",
    rotulo: "View tags in use",
    explicacao:
      "Shows which tags the company already uses and in how many conversations, so the agent reuses them instead of inventing a similar one.",
    oQueToca: "Operation organization",
    risco: "seguro",
    pacotes: ["organizar", "atender"],
  },

  // ---- respostas prontas ----
  {
    name: "crm_list_message_templates",
    category: "read",
    rotulo: "View quick replies",
    explicacao:
      "Lists the texts the company shared with the team to answer common situations, with each one's shortcut and the variables each text uses.",
    oQueToca: "Quick replies",
    risco: "seguro",
    pacotes: ["atender", "organizar"],
  },
  {
    name: "crm_render_message_template",
    category: "read",
    rotulo: "Fill in a quick reply",
    explicacao:
      "Takes a quick reply and fills in the blanks with the client's data and the values the external system provides, flagging if any were left unfilled. Doesn't send anything.",
    oQueToca: "Quick replies",
    risco: "seguro",
    pacotes: ["atender", "organizar"],
  },

  // ---- entradas automáticas de contatos ----
  {
    name: "crm_list_webhook_sources",
    category: "read",
    rotulo: "View automatic contact intakes",
    explicacao:
      "Shows the channels through which contacts arrive automatically from the website or another system, whether each one is on, and when it last received a contact.",
    oQueToca: "Automatic contact intake",
    risco: "seguro",
    pacotes: ["organizar"],
  },
  {
    name: "crm_list_webhook_source_events",
    category: "read",
    rotulo: "View what came in through an intake",
    explicacao:
      "Shows the latest contacts that came in through a source and what information came with them, to find out why something didn't arrive as it should.",
    oQueToca: "Automatic contact intake",
    risco: "seguro",
    pacotes: ["organizar"],
  },
  {
    name: "crm_create_webhook_source",
    category: "write",
    rotulo: "Create an automatic contact intake",
    explicacao:
      "Opens a new address for the company's website to send contacts straight into a pipeline. From then on it starts receiving outside contacts on its own.",
    oQueToca: "Automatic contact intake",
    risco: "critico",
    pacotes: ["organizar"],
    apenasHumano: true,
  },
  {
    name: "crm_set_webhook_source_active",
    category: "write",
    rotulo: "Turn a contact intake on or off",
    explicacao:
      "Turns a source's contact intake back on, or off. When off, your site's form stays live and no one on the other end is notified.",
    oQueToca: "Automatic contact intake",
    risco: "critico",
    pacotes: ["organizar"],
    apenasHumano: true,
  },

  // ---- regras automáticas ----
  {
    name: "crm_list_automation_rules",
    category: "read",
    rotulo: "View automatic rules",
    explicacao:
      "Shows what the company set up to happen on its own, what triggers each rule, and whether it's on.",
    oQueToca: "Automatic rules",
    risco: "seguro",
    pacotes: ["organizar"],
  },
  {
    name: "crm_list_automation_runs",
    category: "read",
    rotulo: "View what the rules triggered",
    explicacao:
      "Shows what ran on its own recently and what went wrong, to find out what stopped working without anyone noticing.",
    oQueToca: "Automatic rules",
    risco: "seguro",
    pacotes: ["organizar"],
  },
  {
    name: "crm_set_automation_rule_active",
    category: "write",
    rotulo: "Turn an automatic rule on or off",
    explicacao:
      "Makes a rule start running on its own, whenever its trigger happens, or stop running. When on, it can talk to real clients.",
    oQueToca: "Automatic rules",
    risco: "critico",
    pacotes: ["organizar"],
    apenasHumano: true,
  },

  // ---- time ----
  {
    name: "crm_list_team_members",
    category: "read",
    rotulo: "View who works at the company",
    explicacao:
      "Lists the people on the team and what each one can do here, so the agent knows who to hand a conversation to.",
    oQueToca: "Support team",
    risco: "seguro",
    pacotes: ["organizar", "escalar"],
  },
]);
