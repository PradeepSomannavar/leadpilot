/** Zod schemas for webhook-sources e automation-rules (feature Webhooks, Task 12). */
import { z } from "zod";
import { webhookFormFieldsSchema } from "@/lib/webhooks/formulario";

import { ESCOLHAS_NO_ENVIO } from "@/lib/agenda/escolha-no-envio";
import { condicoesDeCampo, conditionsSchema } from "@/lib/automation/conditions";
import type { Conditions, RuleCondition } from "@/lib/automation/conditions";
import { CAMPOS_DE_ETIQUETA_GOOGLE_ADS } from "@/lib/automation/etiquetas-google-ads";
import { configDoAniversario } from "@/lib/automation/aniversario-do-contato";
import {
  GATILHO_DE_DATA_DO_FUNIL,
  configDoGatilhoDeData,
} from "@/lib/automation/gatilho-de-data-do-funil";
import {
  GATILHO_ETAPA_PARADA,
  GATILHO_SILENCIO,
  configDaEtapaParada,
  configDoSilencio,
} from "@/lib/automation/gatilhos-de-tempo";

/** Os gatilhos que o motor reconhece, e a entidade que cada um tem que trazer. */
export const ENTIDADE_ESPERADA_POR_GATILHO = {
  "lead.created": "crm_lead",
  "lead.stage_changed": "crm_lead",
  // Os quatro do ENCAMENTO (#1528), que nascem do trigger do banco
  // `fn_emit_event_on_lead_change`:
  "lead.won": "crm_lead",
  "lead.lost": "crm_lead",
  "lead.reopened": "crm_lead",
  "lead.assigned": "crm_lead",
  "message.received": "message",
  // A entrega FALHOU depois de aceita — o 131047 que a Meta recusa pelo
  // webhook de status, o timeout do transporte, o pré-voo do próprio envio. …
  "message.failed": "message",
  "lead.tag_added": "crm_lead",
  "contact.tag_added": "contact",
  // O contato GANHOU telefone (#2812): a ficha que estava sem número passa a ter
  // um.
  "contact.phone_added": "contact",
  // O aniversário nasce do cron `contact-birthdays`, e não de uma ação de
  // alguém: a entidade que ele traz é o próprio contato que faz aniversário.
  "contact.birthday": "contact",
  "appointment.created": "calendar_appointment",
  "appointment.confirmed": "calendar_appointment",
  "appointment.rescheduled": "calendar_appointment",
  "appointment.cancelled": "calendar_appointment",
  // Desfecho (#1612): quem acompanha compromisso por webhook precisa saber se a
  // pessoa VEIO — comparecimento e falta não eram gatilho, e a única fonte …
  "appointment.completed": "calendar_appointment",
  "appointment.no_show": "calendar_appointment",
  // O gatilho de DATA do funil (#989) também nasce do relógio, e não de uma
  // ação de alguém — quem o emite é a varredura `lead-date-field-due`, e a …
  "lead.date_field_due": "crm_lead",
  // Os dois gatilhos por TEMPO (#1540): silêncio e etapa parada.
  "lead.silent_for": "crm_lead",
  "lead.stage_stale": "crm_lead",
  // O NEGÓCIO FOI EDITADO (#1749): o gatilho de "negócio alterado".
  "lead.updated": "crm_lead",
  // A LIGAÇÃO RECEBIDA QUE NINGUÉM ATENDEU (#4365). Nasce do worker de voz
  // (`workers/voice-agent`, via `lib/voip/evento-de-ligacao-perdida.ts`), que é …
  "voice_call.missed": "contact",
} as const;

export type GatilhoDeAutomacao = keyof typeof ENTIDADE_ESPERADA_POR_GATILHO;

/**
 * Os gatilhos cujo `entity_kind` no `event_log` é `'lead'`: os quatro que o
 * trigger `fn_emit_event_on_lead_change` grava via `fn_log_event`, que deriva a …
 */
export const GATILHOS_DO_TRIGGER_DE_LEAD = [
  "lead.won",
  "lead.lost",
  "lead.reopened",
  "lead.assigned",
] as const satisfies readonly GatilhoDeAutomacao[];

/** As ações que regravam o status ou o dono do lead — vetadas nos gatilhos acima. */
export const ACOES_QUE_REGRAVAM_O_LEAD = ["assign_owner", "create_or_move_lead"] as const;

export const MENSAGEM_DO_LACO_DE_LEAD =
  "With this trigger the automation can't assign an owner or move the lead: the change itself would fire the automation again, endlessly.";

/**
 * Os tipos de ação que uma regra declara, DESCOBRINDO os que estão DENTRO de
 * um `ai_decide` (#1970).
 */
function tiposDeAcao(actions: readonly { type: string; config?: Record<string, unknown> }[] | undefined): string[] {
  const tipos: string[] = [];
  for (const a of actions ?? []) {
    if (a.type === "ai_decide") {
      const opcoes = Array.isArray(a.config?.opcoes) ? (a.config.opcoes as Array<{ acao?: { type?: unknown } }>) : [];
      for (const opcao of opcoes) {
        const alvo = typeof opcao?.acao?.type === "string" ? opcao.acao.type : null;
        if (alvo) tipos.push(alvo);
      }
      continue;
    }
    tipos.push(a.type);
  }
  return tipos;
}

/** As ações da regra que fechariam laço com o gatilho dela (vazio = regra segura). */
export function acoesQueFechamLaco(
  triggerEvent: string | undefined,
  actions: readonly { type: string; config?: Record<string, unknown> }[] | undefined,
): string[] {
  if (!triggerEvent || !(GATILHOS_DO_TRIGGER_DE_LEAD as readonly string[]).includes(triggerEvent)) return [];
  const fecham: string[] = [];
  for (const acao of actions ?? []) {
    // A EXCEÇÃO #2769: a porta do ganho. Em `lead.won`, `create_or_move_lead`
    // declarada NA PRÓPRIA regra é a continuação do negócio para o funil de …
    const ehContinuacaoDoGanho = acao.type === "create_or_move_lead" && triggerEvent === "lead.won";
    for (const tipo of tiposDeAcao([acao])) {
      if (!(ACOES_QUE_REGRAVAM_O_LEAD as readonly string[]).includes(tipo)) continue;
      if (ehContinuacaoDoGanho && tipo === "create_or_move_lead") continue;
      fecham.push(tipo);
    }
  }
  return fecham;
}

function recusarLacoDeLead(
  regra: { trigger_event?: string; actions?: readonly { type: string }[] },
  ctx: z.RefinementCtx,
): void {
  if (!acoesQueFechamLaco(regra.trigger_event, regra.actions).length) return;
  ctx.addIssue({ code: "custom", path: ["actions"], message: MENSAGEM_DO_LACO_DE_LEAD });
}

/** O gatilho cujo payload é a lista de NOMES de campo que a edição mudou (#1749). */
export const GATILHO_DO_NEGOCIO_ALTERADO = "lead.updated" satisfies GatilhoDeAutomacao;

/** A frase da recusa, a MESMA na porta da API (`t()`) e no desenho da regra. */
export const MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO =
  "The “was changed” condition only exists in the “deal changed” trigger (when a deal is edited): change the trigger or choose another operator.";

/** As condições `campo_alterado` que NÃO podem existir com este gatilho. */
export function condicoesQueSoExistemNoNegocioAlterado(
  triggerEvent: string | undefined,
  conditions: Conditions | undefined,
): RuleCondition[] {
  if (!conditions) return [];
  const doCampoAlterado = condicoesDeCampo(conditions).filter((c) => c.op === "campo_alterado");
  if (!doCampoAlterado.length) return [];
  return triggerEvent === GATILHO_DO_NEGOCIO_ALTERADO ? [] : doCampoAlterado;
}

function recusarCampoAlteradoForaDoGatilho(
  regra: { trigger_event?: string; conditions?: Conditions },
  ctx: z.RefinementCtx,
): void {
  if (!condicoesQueSoExistemNoNegocioAlterado(regra.trigger_event, regra.conditions).length) return;
  ctx.addIssue({
    code: "custom",
    path: ["conditions"],
    message: MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO,
  });
}

export const TRIGGER_EVENTS = Object.keys(ENTIDADE_ESPERADA_POR_GATILHO) as [
  GatilhoDeAutomacao,
  ...GatilhoDeAutomacao[],
];

/**
 * As condições de uma regra (#2727): o schema e o avaliador vivem juntos em
 * `lib/automation/conditions.ts`, para a tela, a porta da API e o motor lerem a …
 */
export { conditionSchema } from "@/lib/automation/conditions";

/**
 * A FILA do rodízio — a mesma forma em dois lugares: o modo `rodizio` (#2041) e
 * o `fallback` do destino dinâmico (#3804). Uma regra, escrita uma vez:
 */
const filaDoRodizioSchema = z
  .array(z.object({ user_id: z.string().uuid(), pausado: z.boolean() }))
  .min(1)
  .max(50)
  .superRefine((fila, ctx) => {
    const vistos = new Set<string>();
    for (const [indice, pessoa] of fila.entries()) {
      if (vistos.has(pessoa.user_id)) {
        ctx.addIssue({
          code: "custom",
          path: [indice, "user_id"],
          message: "Each person appears only once in the round-robin queue.",
        });
      }
      vistos.add(pessoa.user_id);
    }
  });

/**
 * Os destinos que a regra pode pedir no modo `destino` (#3804) — o vocabulário
 * é o MESMO de `CandidatoDoDestino`, em `lib/automation/destino-do-atribuir`.
 */
export const DESTINOS_DO_ATRIBUTO = ["responsavel_do_negocio", "dono_da_carteira"] as const;

/**
 * O `config` de `assign_owner` (#2041): uma pessoa fixa, a forma de sempre, ou
 * um RODÍZIO, em que a posição na `fila` é a ordem e `pausado` tira a pessoa da …
 */
export const configDoAtribuirSchema = z.discriminatedUnion("modo", [
  z.object({
    modo: z.literal("fixo").optional(),
    user_id: z.string().uuid(),
    /** #3514 — o cliente vai junto com o negócio? Desligado por padrão. */
    contato: z.boolean().optional(),
    /** #3514 — as conversas abertas do cliente vão junto? Desligado por padrão. */
    conversas: z.boolean().optional(),
  }),
  z.object({
    modo: z.literal("rodizio"),
    fila: filaDoRodizioSchema,
  }),
  z.object({
    modo: z.literal("destino"),
    destinos: z
      .array(z.enum(DESTINOS_DO_ATRIBUTO))
      .min(1)
      .max(DESTINOS_DO_ATRIBUTO.length)
      .superRefine((destinos, ctx) => {
        if (new Set(destinos).size !== destinos.length) {
          ctx.addIssue({
            code: "custom",
            message: "Each destination appears only once: their order is the order in which they're tried.",
          });
        }
      }),
    fallback: z.discriminatedUnion("modo", [
      z.object({ modo: z.literal("fixo"), user_id: z.string().uuid() }),
      z.object({ modo: z.literal("rodizio"), fila: filaDoRodizioSchema }),
    ]),
    contato: z.boolean().optional(),
    conversas: z.boolean().optional(),
  }),
]);

/**
 * O rodízio está nesta ação? Vale para os DOIS lugares onde ele mora: o modo
 * `rodizio` de sempre e o `fallback` do destino dinâmico (#3804).
 */
const ehRodizio = (acao: { type: string; config?: unknown }) => {
  if (acao.type !== "assign_owner") return false;
  const config = acao.config as { modo?: unknown; fallback?: { modo?: unknown } } | undefined;
  return config?.modo === "rodizio" || config?.fallback?.modo === "rodizio";
};

export const MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR =
  "An automation has at most one agent rotation, as a direct action: each person's turn is counted per automation.";

/**
 * Uma regra tem no máximo UM rodízio, e só como ação direta. A vez de cada
 * pessoa é contada por regra (`fn_automation_rodizio_atribuir` lê a fila da …
 */
function umRodizioPorRegra(
  acoes: ReadonlyArray<{ type: string; config?: unknown }>,
  ctx: z.RefinementCtx,
): void {
  let rodizios = 0;
  for (const [indice, acao] of acoes.entries()) {
    if (acao.type === "ai_decide") {
      const opcoes = (acao.config as { opcoes?: Array<{ acao?: { type: string; config?: unknown } }> }).opcoes ?? [];
      for (const [k, opcao] of opcoes.entries()) {
        if (opcao.acao && ehRodizio(opcao.acao)) {
          ctx.addIssue({
            code: "custom",
            path: [indice, "config", "opcoes", k, "acao", "config", "modo"],
            message: MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR,
          });
        }
      }
      continue;
    }
    if (ehRodizio(acao) && ++rodizios > 1) {
      ctx.addIssue({ code: "custom", path: [indice, "config", "modo"], message: MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR });
    }
  }
}

/**
 * As ações FIXAS do motor — a fonte única de "que ações existem, e com que
 * config".
 */
const acoesFixas = [
  z.object({
    type: z.literal("create_or_move_lead"),
    config: z.object({
      pipeline_id: z.string().uuid(),
      stage_id: z.string().uuid(),
      /** #4297 — O MOTIVO DA PERDA, quando a etapa de destino é de perda. */
      lost_reason: z.preprocess(
        (v) => (v === "" ? undefined : v),
        z.string().trim().min(1).max(500).optional(),
      ),
    }),
  }),
  z.object({
    type: z.literal("send_whatsapp_message"),
    config: z.object({
      channel_session_id: z.string().uuid(),
      template: z.string().min(1).max(2000),
      /**
       * #2734 — MÍDIA OPCIONAL por URL. Quando presente, o `template` deixa de ser
       * a mensagem inteira e vira a LEGENDA da mídia (imagem, vídeo, áudio ou …
       */
      media_url: z.string().url().max(2000).nullish(),
      /**
       * #3813 — "Quando o contato tiver horário marcado": `adiar` (padrão, o
       * comportamento de hoje), `enviar` ou `nao_enviar` (pulo registrado com …
       */
      quando_ha_compromisso: z.enum(ESCOLHAS_NO_ENVIO).optional(),
    }),
  }),
  // #2726 — o e-mail como SAÍDA. O transporte não é configuração da regra:
  z.object({
    type: z.literal("send_email"),
    config: z.object({
      destinatario: z.enum(["contato", "dono_do_lead", "membro_da_equipe", "fixo"]),
      // O editor guarda o campo como "" (input controlado) quando o modo não
      // é `fixo`;
      email_fixo: z.preprocess(
        (v) => (v === "" ? undefined : v),
        z.string().email("Invalid email").max(320).optional(),
      ),
      // Mesma tolerância de `email_fixo`: o editor deixa o campo em "" quando o
      // modo não é `membro_da_equipe`.
      membro_id: z.preprocess(
        (v) => (v === "" ? undefined : v),
        z.string().uuid().optional(),
      ),
      // Assunto e corpo levam as MESMAS variáveis do WhatsApp: `{{nome}}`,
      // `{{primeiro_nome}}`, `{{lead.*}}` e o campo do funil (`{{destino}}`). …
      assunto: z.string().min(1).max(200),
      corpo: z.string().min(1).max(5000),
      // Texto simples (padrão) ou HTML simples — negrito, links e quebras.
      formato: z.enum(["texto", "html"]).optional(),
    }).superRefine((config, ctx) => {
      // Sem isto, `fixo` sem endereço salvaria e só falharia na execução
      // (`missing_config` em send-email.ts) — a regra "salva" que nunca envia.
      if (config.destinatario === "fixo" && !config.email_fixo) {
        ctx.addIssue({
          code: "custom",
          path: ["email_fixo"],
          message: "Enter the email address that receives this rule's sends.",
        });
      }
      // Mesma régua do endereço fixo: sem a pessoa escolhida, a regra salvaria
      // e só falharia no disparo (`sem_membro` em send-email.ts).
      if (config.destinatario === "membro_da_equipe" && !config.membro_id) {
        ctx.addIssue({
          code: "custom",
          path: ["membro_id"],
          message: "Choose the team member who receives this rule's sends.",
        });
      }
    }),
  }),
  z.object({
    type: z.literal("add_tag"),
    config: z.object({
      tags: z.array(z.string().min(1).max(60)).max(10),
      google_ads_fields: z.array(z.enum(CAMPOS_DE_ETIQUETA_GOOGLE_ADS)).max(5).optional(),
      /**
       * #2498 — onde a etiqueta é GRAVADA: `card` (padrão, o comportamento de
       * sempre) ou `contato`. Opcional de propósito:
       */
      destino: z.enum(["card", "contato"]).optional(),
    }).superRefine((config, ctx) => {
      const campos = config.google_ads_fields ?? [];
      const quantidade = config.tags.length + campos.length;
      if (quantidade < 1 || quantidade > 10) {
        ctx.addIssue({ code: "custom", path: ["tags"], message: "Choose from one to ten tags, including the Google Ads fields." });
      }
      if (new Set(campos).size !== campos.length) {
        ctx.addIssue({ code: "custom", path: ["google_ads_fields"], message: "Choose each Google Ads field only once." });
      }
    }),
  }),
  // A irmã da `add_tag`: TIRA as etiquetas, do card ou do contato, com a mesma
  // forma de config e o mesmo destino padrão (`card`).
  z.object({
    type: z.literal("remove_tag"),
    config: z.object({
      tags: z.array(z.string().min(1).max(60)).min(1).max(10),
      destino: z.enum(["card", "contato"]).optional(),
    }),
  }),
  z.object({ type: z.literal("assign_owner"), config: configDoAtribuirSchema }),
  /**
   * #3881 — a automação classifica a conversa num SETOR (a fila que decide para
   * quem ela é distribuída, 9062). `sector_id` é obrigatório:
   */
  z.object({
    type: z.literal("define_sector"),
    config: z.object({
      sector_id: z.string().uuid(),
      sobrescrever_setor_manual: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("send_ai_message"),
    config: z.object({
      /** Agente PUBLICADO que assina a mensagem. */
      agent_id: z.string().uuid(),
      channel_session_id: z.string().uuid(),
      /**
       * O que fazer com os dados do formulário. Mesmo teto do `prompt_hint` de
       * um passo de follow-up (1000):
       */
      instruction: z.string().min(1).max(1000),
      /** #3813 — mesma escolha da irmã `send_whatsapp_message`. */
      quando_ha_compromisso: z.enum(ESCOLHAS_NO_ENVIO).optional(),
    }),
  }),
  z.object({
    type: z.literal("call_webhook"),
    config: z.object({
      url: z.string().url().max(2000),
      // Input do usuário (plaintext, write-only) — a rota troca por secret_enc.
      secret: z.string().max(200).optional(),
      // Ciphertext hex (round-trip do editor: GET devolve, PATCH preserva).
      secret_enc: z.string().max(4000).optional(),
      /** Opt-in do RESPONSÁVEL (#1612, mesma régua proposta em #1528). */
      include_owner: z.boolean().optional(),
    }),
  }),
  // #2647 — a ação alcança o fluxo de ATENDIMENTO, e o caminho é o do produto
  // (iniciarFluxoDeAtendimento, `coletando`), não o enroll de follow-up. …
  z.object({
    type: z.literal("start_message_flow"),
    config: z.object({
      flow_pointer_id: z.string().uuid(),
      surface: z.enum(["followup", "atendimento"]).optional(),
      /**
       * Se o contato já está em OUTRO fluxo (ativo ou esperando), encerra aquele
       * e inscreve neste. Desligado por padrão:
       */
      replace_live_flow: z.boolean().optional(),
    }),
  }),
  // #1540 — a ação que NUNCA fala com o cliente: grava `crm_tasks` e avisa o
  // responsável.
  z.object({
    type: z.literal("create_task"),
    config: z.object({
      /** Título com `{{lead.title}}` e `{{contact.name}}`. */
      titulo: z.string().min(1).max(200),
      vence_em_dias: z.number().int().min(0).max(365),
      atribuir_a: z.union([
        z.literal("dono_do_lead"),
        z.object({ usuario_id: z.string().uuid() }),
      ]),
      prioridade: z.enum(["low", "medium", "high", "urgent"]),
    }),
  }),
  // #1752 — a SEQUÊNCIA: aplicar um plano de tarefas (`task_plans[]` em
  // `organizations.settings.task_plans`) ao negócio, criando as N tarefas de …
  z.object({
    type: z.literal("apply_task_plan"),
    config: z.object({
      plano_id: z.string().trim().min(1).max(64),
    }),
  }),
  // #3727 — a PONTE para o gatilho de data do funil (#989): grava a data do
  // atendimento num campo de DATA do negócio, e é a regra "Quando faltarem N …
  z.object({
    type: z.literal("set_lead_date_field"),
    config: z.object({
      pipeline_id: z.string().uuid(),
      campo: z.string().trim().min(1).max(80),
    }),
  }),
  // #2642 — a ação que avisa a EQUIPE na virada para ganho. O recorte do
  // mantenedor no PR #2834 deixou UM caminho:
  z.object({
    type: z.literal("notify_team"),
    // `strictObject` SÓ aqui, entre as ações: é o único destino que a regra não
    // pode carregar.
    config: z.strictObject({
      canal: z.literal("whatsapp"),
    }),
  }),
] as const;

/**
 * O domínio de escolha da `ai_decide`: UMA ação-alvo por opção, e a ação tem
 * que ser uma das fixas.
 */
export const acaoAlvoSchema = z.discriminatedUnion("type", [...acoesFixas]);

/** Uma opção do `ai_decide` (#1970) — o conjunto FINITO que a IA pode escolher. */
export const opcaoDoAiDecideSchema = z.object({
  id: z.string().min(1).max(60),
  rotulo: z.string().min(1).max(120),
  acao: acaoAlvoSchema,
});

export const aiDecideSchema = z.object({
  type: z.literal("ai_decide"),
  config: z.object({
    /** O REGISTRO EXPLÍCITO do custo de token (#1970). */
    custo_de_token: z.literal(true),
    /** A instrução de quem montou a regra — o que a IA pondera ao escolher. */
    instrucao: z.string().min(1).max(1000),
    /** O conjunto FINITO de opções: 2 a 6, cada uma com id único. */
    opcoes: z
      .array(opcaoDoAiDecideSchema)
      .min(2)
      .max(6)
      .superRefine((opcoes, ctx) => {
        const vistos = new Set<string>();
        for (const [indice, opcao] of opcoes.entries()) {
          if (vistos.has(opcao.id)) {
            ctx.addIssue({
              code: "custom",
              path: [indice, "id"],
              message: "Each option needs a unique id: it's the id the AI chooses and the one the execution matches.",
            });
          }
          vistos.add(opcao.id);
        }
      }),
  }),
});

export const actionSchema = z.discriminatedUnion("type", [...acoesFixas, aiDecideSchema]);

export const createWebhookSourceSchema = z.object({
  name: z.string().min(1).max(120),
  default_pipeline_id: z.string().uuid(),
  default_stage_id: z.string().uuid(),
  redirect_to: z.string().url().max(2000).nullish(),
  field_map: z
    .object({
      name: z.array(z.string()).optional(),
      phone: z.array(z.string()).optional(),
      email: z.array(z.string()).optional(),
    })
    .optional(),
  form_fields: webhookFormFieldsSchema.optional(),
  secret: z.string().min(16).max(200).nullish(),
});
export const updateWebhookSourceSchema = createWebhookSourceSchema.partial().extend({
  name: z.string().trim().min(1).max(120).optional(),
  is_active: z.boolean().optional(),
  authorize_ai_on_capture: z.boolean().optional(),
  /**
   * A opção do #2316: quando o `external_id` já existe, ATUALIZAR o card da
   * MESMA fonte em vez de descartar o envio como reenvio.
   */
  update_existing_lead_on_capture: z.boolean().optional(),
  /**
   * A opção do #3101: quando o envio NÃO traz `external_id` e o contato casado
   * já tem card ABERTO no mesmo funil, ATUALIZAR esse card (campos e etapa) em …
   */
  reuse_open_lead_on_capture: z.boolean().optional(),
  /** A PÁGINA da Meta que esta fonte representa (issue #3768, migration 9320). */
  meta_page_id: z
    .string()
    .regex(/^\d{1,32}$/, "The page id is digits only.")
    .nullish(),
  /** O token de PÁGINA, em texto claro, só nesta entrada (issue #3768). */
  meta_page_token: z.string().min(32).max(1000).nullish(),
  /**
   * A opção da fatia 1-bis: quando o aviso chega sem as respostas (o normal),
   * buscar as respostas na Graph API com o token da página.
   */
  meta_lead_retrieval: z.boolean().optional(),
});

export const createAutomationRuleSchema = z
  .object({
    name: z.string().min(1).max(120),
    trigger_event: z.enum(TRIGGER_EVENTS),
    conditions: conditionsSchema.default([]),
    actions: z.array(actionSchema).min(1).max(10).superRefine(umRodizioPorRegra),
    /** O que o gatilho precisa saber além do nome dele (#989). */
    trigger_config: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine(exigirConfigDoGatilhoDeData)
  .superRefine(exigirConfigDosGatilhosDeTempo)
  .superRefine(exigirIdDaFonteWebhook)
  .superRefine(recusarLimitePorContatoTorto)
  .superRefine(recusarAntecedenciaTorta)
  .superRefine(recusarLacoDeLead)
  .superRefine(recusarCampoAlteradoForaDoGatilho);

/** "Dias de antecedência" do aniversário (#3726) é um inteiro de 0 a 365. */
function recusarAntecedenciaTorta(
  regra: { trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const config = regra.trigger_config;
  if (!config || !("dias_antecedencia" in config)) return;
  if (configDoAniversario(config)) return;
  ctx.addIssue({
    code: "custom",
    path: ["trigger_config", "dias_antecedencia"],
    message: "Choose between 0 and 365 days in advance (0 = on the birthday).",
  });
}

function exigirIdDaFonteWebhook(
  regra: { trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const sourceId = regra.trigger_config?.webhook_source_id;
  if (sourceId === undefined || sourceId === null) return;
  if (typeof sourceId !== "string" || !z.string().uuid().safeParse(sourceId).success) {
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config", "webhook_source_id"],
      message: "Choose a valid form source.",
    });
  }
}

/** "No máximo uma vez por contato" (#2974) é LIGADO/DESLIGADO — booleano. */
function recusarLimitePorContatoTorto(
  regra: { trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const valor = regra.trigger_config?.uma_vez_por_contato;
  if (valor === undefined || valor === null || typeof valor === "boolean") return;
  ctx.addIssue({
    code: "custom",
    path: ["trigger_config", "uma_vez_por_contato"],
    message: "The “once per contact” option only accepts on or off.",
  });
}

/**
 * O gatilho de data sem a configuração dele é uma regra que NUNCA dispara — a
 * varredura não sabe onde olhar.
 */
/**
 * Os gatilhos por TEMPO (#1540) sem a configuração deles: mesma recusa do
 * gatilho de data, pela mesma razão — a varredura precisa saber N dias (e, no …
 */
function exigirConfigDosGatilhosDeTempo(
  regra: { trigger_event: string; trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  if (regra.trigger_event === GATILHO_SILENCIO) {
    if (configDoSilencio(regra.trigger_config)) return;
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config"],
      message: "Choose how many days of silence and whose silence it is (team, customer or either).",
    });
    return;
  }
  if (regra.trigger_event === GATILHO_ETAPA_PARADA) {
    if (configDaEtapaParada(regra.trigger_config)) return;
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config"],
      message: "Choose how many days the deal has been stalled in the same stage.",
    });
  }
}

function exigirConfigDoGatilhoDeData(
  regra: { trigger_event: string; trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  if (regra.trigger_event !== GATILHO_DE_DATA_DO_FUNIL) return;
  if (configDoGatilhoDeData(regra.trigger_config)) return;
  ctx.addIssue({
    code: "custom",
    path: ["trigger_config"],
    message: "Choose the pipeline, the date field and how many days ahead to notify.",
  });
}

export const updateAutomationRuleSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    trigger_event: z.enum(TRIGGER_EVENTS).optional(),
    conditions: conditionsSchema.optional(),
    actions: z.array(actionSchema).min(1).max(10).superRefine(umRodizioPorRegra).optional(),
    trigger_config: z.record(z.string(), z.unknown()).optional(),
    is_active: z.boolean().optional(),
  })
  .superRefine((patch, ctx) => {
    // O PATCH que troca o gatilho PARA o de data, sem mandar a configuração,
    // deixaria a regra existindo e jamais disparando — mesmo defeito da criação …
    if (patch.trigger_event !== GATILHO_DE_DATA_DO_FUNIL) return;
    if (configDoGatilhoDeData(patch.trigger_config)) return;
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config"],
      message: "Choose the pipeline, the date field and how many days ahead to notify.",
    });
  })
  .superRefine((patch, ctx) => {
    // O PATCH que troca o gatilho PARA um dos gatilhos por tempo, sem mandar a
    // configuração, produz o mesmo calado da criação (#1540):
    exigirConfigDosGatilhosDeTempo(patch as { trigger_event: string; trigger_config?: Record<string, unknown> }, ctx);
  })
  .superRefine(exigirIdDaFonteWebhook)
  .superRefine(recusarLimitePorContatoTorto)
  .superRefine(recusarAntecedenciaTorta)
  // Só vê o laço quando o PATCH traz gatilho E ações; o PATCH parcial é
  // conferido contra a regra gravada na rota.
  .superRefine(recusarLacoDeLead);

export type CreateWebhookSourceInput = z.infer<typeof createWebhookSourceSchema>;
export type UpdateWebhookSourceInput = z.infer<typeof updateWebhookSourceSchema>;
export type CreateAutomationRuleInput = z.infer<typeof createAutomationRuleSchema>;
export type UpdateAutomationRuleInput = z.infer<typeof updateAutomationRuleSchema>;
