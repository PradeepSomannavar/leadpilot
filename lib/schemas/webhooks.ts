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

export const ENTIDADE_ESPERADA_POR_GATILHO = {
  "lead.created": "crm_lead",
  "lead.stage_changed": "crm_lead",
  "lead.won": "crm_lead",
  "lead.lost": "crm_lead",
  "lead.reopened": "crm_lead",
  "lead.assigned": "crm_lead",
  "message.received": "message",
  "message.failed": "message",
  "lead.tag_added": "crm_lead",
  "contact.tag_added": "contact",
  "contact.phone_added": "contact",
  "contact.birthday": "contact",
  "appointment.created": "calendar_appointment",
  "appointment.confirmed": "calendar_appointment",
  "appointment.rescheduled": "calendar_appointment",
  "appointment.cancelled": "calendar_appointment",
  "appointment.completed": "calendar_appointment",
  "appointment.no_show": "calendar_appointment",
  "lead.date_field_due": "crm_lead",
  "lead.silent_for": "crm_lead",
  "lead.stage_stale": "crm_lead",
  "lead.updated": "crm_lead",
  "voice_call.missed": "contact",
} as const;

export type GatilhoDeAutomacao = keyof typeof ENTIDADE_ESPERADA_POR_GATILHO;

export const GATILHOS_DO_TRIGGER_DE_LEAD = [
  "lead.won",
  "lead.lost",
  "lead.reopened",
  "lead.assigned",
] as const satisfies readonly GatilhoDeAutomacao[];

export const ACOES_QUE_REGRAVAM_O_LEAD = ["assign_owner", "create_or_move_lead"] as const;

export const MENSAGEM_DO_LACO_DE_LEAD =
  "With this trigger the automation can't assign an owner or move the lead: the change itself would fire the automation again, endlessly.";

function typesOfAction(actions: readonly { type: string; config?: Record<string, unknown> }[] | undefined): string[] {
  const types: string[] = [];
  for (const a of actions ?? []) {
    if (a.type === "ai_decide") {
      const options = Array.isArray(a.config?.opcoes) ? (a.config.opcoes as Array<{ acao?: { type?: unknown } }>) : [];
      for (const option of options) {
        const target = typeof option?.acao?.type === "string" ? option.acao.type : null;
        if (target) types.push(target);
      }
      continue;
    }
    types.push(a.type);
  }
  return types;
}

export function acoesQueFechamLaco(
  triggerEvent: string | undefined,
  actions: readonly { type: string; config?: Record<string, unknown> }[] | undefined,
): string[] {
  if (!triggerEvent || !(GATILHOS_DO_TRIGGER_DE_LEAD as readonly string[]).includes(triggerEvent)) return [];
  const close: string[] = [];
  for (const action of actions ?? []) {
    const isContinuationOfWon = action.type === "create_or_move_lead" && triggerEvent === "lead.won";
    for (const typeLocal of typesOfAction([action])) {
      if (!(ACOES_QUE_REGRAVAM_O_LEAD as readonly string[]).includes(typeLocal)) continue;
      if (isContinuationOfWon && typeLocal === "create_or_move_lead") continue;
      close.push(typeLocal);
    }
  }
  return close;
}

function rejectLoopOfLead(
  rule: { trigger_event?: string; actions?: readonly { type: string }[] },
  ctx: z.RefinementCtx,
): void {
  if (!acoesQueFechamLaco(rule.trigger_event, rule.actions).length) return;
  ctx.addIssue({ code: "custom", path: ["actions"], message: MENSAGEM_DO_LACO_DE_LEAD });
}

export const GATILHO_DO_NEGOCIO_ALTERADO = "lead.updated" satisfies GatilhoDeAutomacao;

export const MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO =
  "The “was changed” condition only exists in the “deal changed” trigger (when a deal is edited): change the trigger or choose another operator.";

export function condicoesQueSoExistemNoNegocioAlterado(
  triggerEvent: string | undefined,
  conditions: Conditions | undefined,
): RuleCondition[] {
  if (!conditions) return [];
  const ofFieldChanged = condicoesDeCampo(conditions).filter((c) => c.op === "campo_alterado");
  if (!ofFieldChanged.length) return [];
  return triggerEvent === GATILHO_DO_NEGOCIO_ALTERADO ? [] : ofFieldChanged;
}

function rejectFieldChangedOutsideOfTrigger(
  ruleLocal: { trigger_event?: string; conditions?: Conditions },
  ctx: z.RefinementCtx,
): void {
  if (!condicoesQueSoExistemNoNegocioAlterado(ruleLocal.trigger_event, ruleLocal.conditions).length) return;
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

export { conditionSchema } from "@/lib/automation/conditions";

const queueOfRoundRobinSchema = z
  .array(z.object({ user_id: z.string().uuid(), pausado: z.boolean() }))
  .min(1)
  .max(50)
  .superRefine((queue, ctx) => {
    const seenItems = new Set<string>();
    for (const [index, person] of queue.entries()) {
      if (seenItems.has(person.user_id)) {
        ctx.addIssue({
          code: "custom",
          path: [index, "user_id"],
          message: "Each person appears only once in the round-robin queue.",
        });
      }
      seenItems.add(person.user_id);
    }
  });

export const DESTINOS_DO_ATRIBUTO = ["responsavel_do_negocio", "dono_da_carteira"] as const;

export const configDoAtribuirSchema = z.discriminatedUnion("modo", [
  z.object({
    modo: z.literal("fixo").optional(),
    user_id: z.string().uuid(),
    contato: z.boolean().optional(),
    conversas: z.boolean().optional(),
  }),
  z.object({
    modo: z.literal("rodizio"),
    fila: queueOfRoundRobinSchema,
  }),
  z.object({
    modo: z.literal("destino"),
    destinos: z
      .array(z.enum(DESTINOS_DO_ATRIBUTO))
      .min(1)
      .max(DESTINOS_DO_ATRIBUTO.length)
      .superRefine((destinations, ctx) => {
        if (new Set(destinations).size !== destinations.length) {
          ctx.addIssue({
            code: "custom",
            message: "Each destination appears only once: their order is the order in which they're tried.",
          });
        }
      }),
    fallback: z.discriminatedUnion("modo", [
      z.object({ modo: z.literal("fixo"), user_id: z.string().uuid() }),
      z.object({ modo: z.literal("rodizio"), fila: queueOfRoundRobinSchema }),
    ]),
    contato: z.boolean().optional(),
    conversas: z.boolean().optional(),
  }),
]);

const isRoundRobin = (actionLocal: { type: string; config?: unknown }) => {
  if (actionLocal.type !== "assign_owner") return false;
  const config = actionLocal.config as { modo?: unknown; fallback?: { modo?: unknown } } | undefined;
  return config?.modo === "rodizio" || config?.fallback?.modo === "rodizio";
};

export const MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR =
  "An automation has at most one agent rotation, as a direct action: each person's turn is counted per automation.";

function oneRoundRobinByRule(
  actionsLocal: ReadonlyArray<{ type: string; config?: unknown }>,
  ctx: z.RefinementCtx,
): void {
  let roundRobins = 0;
  for (const [indexLocal, actionLocal2] of actionsLocal.entries()) {
    if (actionLocal2.type === "ai_decide") {
      const optionsLocal = (actionLocal2.config as { opcoes?: Array<{ acao?: { type: string; config?: unknown } }> }).opcoes ?? [];
      for (const [k, optionLocal] of optionsLocal.entries()) {
        if (optionLocal.acao && isRoundRobin(optionLocal.acao)) {
          ctx.addIssue({
            code: "custom",
            path: [indexLocal, "config", "opcoes", k, "acao", "config", "modo"],
            message: MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR,
          });
        }
      }
      continue;
    }
    if (isRoundRobin(actionLocal2) && ++roundRobins > 1) {
      ctx.addIssue({ code: "custom", path: [indexLocal, "config", "modo"], message: MENSAGEM_DO_RODIZIO_FORA_DO_LUGAR });
    }
  }
}

const actionsFixed = [
  z.object({
    type: z.literal("create_or_move_lead"),
    config: z.object({
      pipeline_id: z.string().uuid(),
      stage_id: z.string().uuid(),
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
      media_url: z.string().url().max(2000).nullish(),
      quando_ha_compromisso: z.enum(ESCOLHAS_NO_ENVIO).optional(),
    }),
  }),
  z.object({
    type: z.literal("send_email"),
    config: z.object({
      destinatario: z.enum(["contato", "dono_do_lead", "membro_da_equipe", "fixo"]),
      email_fixo: z.preprocess(
        (v) => (v === "" ? undefined : v),
        z.string().email("Invalid email").max(320).optional(),
      ),
      membro_id: z.preprocess(
        (v) => (v === "" ? undefined : v),
        z.string().uuid().optional(),
      ),
      assunto: z.string().min(1).max(200),
      corpo: z.string().min(1).max(5000),
      formato: z.enum(["texto", "html"]).optional(),
    }).superRefine((config, ctx) => {
      if (config.destinatario === "fixo" && !config.email_fixo) {
        ctx.addIssue({
          code: "custom",
          path: ["email_fixo"],
          message: "Enter the email address that receives this rule's sends.",
        });
      }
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
      destino: z.enum(["card", "contato"]).optional(),
    }).superRefine((config, ctx) => {
      const fields = config.google_ads_fields ?? [];
      const quantity = config.tags.length + fields.length;
      if (quantity < 1 || quantity > 10) {
        ctx.addIssue({ code: "custom", path: ["tags"], message: "Choose from one to ten tags, including the Google Ads fields." });
      }
      if (new Set(fields).size !== fields.length) {
        ctx.addIssue({ code: "custom", path: ["google_ads_fields"], message: "Choose each Google Ads field only once." });
      }
    }),
  }),
  z.object({
    type: z.literal("remove_tag"),
    config: z.object({
      tags: z.array(z.string().min(1).max(60)).min(1).max(10),
      destino: z.enum(["card", "contato"]).optional(),
    }),
  }),
  z.object({ type: z.literal("assign_owner"), config: configDoAtribuirSchema }),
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
      agent_id: z.string().uuid(),
      channel_session_id: z.string().uuid(),
      instruction: z.string().min(1).max(1000),
      quando_ha_compromisso: z.enum(ESCOLHAS_NO_ENVIO).optional(),
    }),
  }),
  z.object({
    type: z.literal("call_webhook"),
    config: z.object({
      url: z.string().url().max(2000),
      secret: z.string().max(200).optional(),
      secret_enc: z.string().max(4000).optional(),
      include_owner: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("start_message_flow"),
    config: z.object({
      flow_pointer_id: z.string().uuid(),
      surface: z.enum(["followup", "atendimento"]).optional(),
      replace_live_flow: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("create_task"),
    config: z.object({
      titulo: z.string().min(1).max(200),
      vence_em_dias: z.number().int().min(0).max(365),
      atribuir_a: z.union([
        z.literal("dono_do_lead"),
        z.object({ usuario_id: z.string().uuid() }),
      ]),
      prioridade: z.enum(["low", "medium", "high", "urgent"]),
    }),
  }),
  z.object({
    type: z.literal("apply_task_plan"),
    config: z.object({
      plano_id: z.string().trim().min(1).max(64),
    }),
  }),
  z.object({
    type: z.literal("set_lead_date_field"),
    config: z.object({
      pipeline_id: z.string().uuid(),
      campo: z.string().trim().min(1).max(80),
    }),
  }),
  z.object({
    type: z.literal("notify_team"),
    config: z.strictObject({
      canal: z.literal("whatsapp"),
    }),
  }),
] as const;

export const acaoAlvoSchema = z.discriminatedUnion("type", [...actionsFixed]);

export const opcaoDoAiDecideSchema = z.object({
  id: z.string().min(1).max(60),
  rotulo: z.string().min(1).max(120),
  acao: acaoAlvoSchema,
});

export const aiDecideSchema = z.object({
  type: z.literal("ai_decide"),
  config: z.object({
    custo_de_token: z.literal(true),
    instrucao: z.string().min(1).max(1000),
    opcoes: z
      .array(opcaoDoAiDecideSchema)
      .min(2)
      .max(6)
      .superRefine((optionsLocal2, ctx) => {
        const seenItemsLocal = new Set<string>();
        for (const [indexLocal2, optionLocal2] of optionsLocal2.entries()) {
          if (seenItemsLocal.has(optionLocal2.id)) {
            ctx.addIssue({
              code: "custom",
              path: [indexLocal2, "id"],
              message: "Each option needs a unique id: it's the id the AI chooses and the one the execution matches.",
            });
          }
          seenItemsLocal.add(optionLocal2.id);
        }
      }),
  }),
});

export const actionSchema = z.discriminatedUnion("type", [...actionsFixed, aiDecideSchema]);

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
  update_existing_lead_on_capture: z.boolean().optional(),
  reuse_open_lead_on_capture: z.boolean().optional(),
  meta_page_id: z
    .string()
    .regex(/^\d{1,32}$/, "The page id is digits only.")
    .nullish(),
  meta_page_token: z.string().min(32).max(1000).nullish(),
  meta_lead_retrieval: z.boolean().optional(),
});

export const createAutomationRuleSchema = z
  .object({
    name: z.string().min(1).max(120),
    trigger_event: z.enum(TRIGGER_EVENTS),
    conditions: conditionsSchema.default([]),
    actions: z.array(actionSchema).min(1).max(10).superRefine(oneRoundRobinByRule),
    trigger_config: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine(requireConfigOfTriggerOfData)
  .superRefine(requireConfigOfTriggersOfTime)
  .superRefine(requireIdOfSourceWebhook)
  .superRefine(rejectLimitByContactInvalid)
  .superRefine(rejectAdvanceInvalid)
  .superRefine(rejectLoopOfLead)
  .superRefine(rejectFieldChangedOutsideOfTrigger);

function rejectAdvanceInvalid(
  ruleLocal2: { trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const config = ruleLocal2.trigger_config;
  if (!config || !("dias_antecedencia" in config)) return;
  if (configDoAniversario(config)) return;
  ctx.addIssue({
    code: "custom",
    path: ["trigger_config", "dias_antecedencia"],
    message: "Choose between 0 and 365 days in advance (0 = on the birthday).",
  });
}

function requireIdOfSourceWebhook(
  ruleLocal3: { trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const sourceId = ruleLocal3.trigger_config?.webhook_source_id;
  if (sourceId === undefined || sourceId === null) return;
  if (typeof sourceId !== "string" || !z.string().uuid().safeParse(sourceId).success) {
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config", "webhook_source_id"],
      message: "Choose a valid form source.",
    });
  }
}

function rejectLimitByContactInvalid(
  ruleLocal4: { trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const value = ruleLocal4.trigger_config?.uma_vez_por_contato;
  if (value === undefined || value === null || typeof value === "boolean") return;
  ctx.addIssue({
    code: "custom",
    path: ["trigger_config", "uma_vez_por_contato"],
    message: "The “once per contact” option only accepts on or off.",
  });
}

function requireConfigOfTriggersOfTime(
  ruleLocal5: { trigger_event: string; trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  if (ruleLocal5.trigger_event === GATILHO_SILENCIO) {
    if (configDoSilencio(ruleLocal5.trigger_config)) return;
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config"],
      message: "Choose how many days of silence and whose silence it is (team, customer or either).",
    });
    return;
  }
  if (ruleLocal5.trigger_event === GATILHO_ETAPA_PARADA) {
    if (configDaEtapaParada(ruleLocal5.trigger_config)) return;
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config"],
      message: "Choose how many days the deal has been stalled in the same stage.",
    });
  }
}

function requireConfigOfTriggerOfData(
  ruleLocal6: { trigger_event: string; trigger_config?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  if (ruleLocal6.trigger_event !== GATILHO_DE_DATA_DO_FUNIL) return;
  if (configDoGatilhoDeData(ruleLocal6.trigger_config)) return;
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
    actions: z.array(actionSchema).min(1).max(10).superRefine(oneRoundRobinByRule).optional(),
    trigger_config: z.record(z.string(), z.unknown()).optional(),
    is_active: z.boolean().optional(),
  })
  .superRefine((patch, ctx) => {
    if (patch.trigger_event !== GATILHO_DE_DATA_DO_FUNIL) return;
    if (configDoGatilhoDeData(patch.trigger_config)) return;
    ctx.addIssue({
      code: "custom",
      path: ["trigger_config"],
      message: "Choose the pipeline, the date field and how many days ahead to notify.",
    });
  })
  .superRefine((patch, ctx) => {
    requireConfigOfTriggersOfTime(patch as { trigger_event: string; trigger_config?: Record<string, unknown> }, ctx);
  })
  .superRefine(requireIdOfSourceWebhook)
  .superRefine(rejectLimitByContactInvalid)
  .superRefine(rejectAdvanceInvalid)
  .superRefine(rejectLoopOfLead);

export type CreateWebhookSourceInput = z.infer<typeof createWebhookSourceSchema>;
export type UpdateWebhookSourceInput = z.infer<typeof updateWebhookSourceSchema>;
export type CreateAutomationRuleInput = z.infer<typeof createAutomationRuleSchema>;
export type UpdateAutomationRuleInput = z.infer<typeof updateAutomationRuleSchema>;
