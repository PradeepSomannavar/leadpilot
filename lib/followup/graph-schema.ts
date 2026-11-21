import { z } from 'zod';
import { variaveisDoModeloSchema } from '@/lib/channels/meta/variaveis-do-fluxo';

import { PRIORIDADES_DA_TAREFA } from '@/lib/tarefas/tipos';
import { ehOpDeData, OPS_DE_DATA } from './condicao-por-data';

/**
 * Flow graph schema for the follow-up automation system.
 * Defines types and Zod validators for nodes, edges, and complete graphs.
 */

export const NODE_TYPES = [
  'trigger',
  'wait',
  'condition',
  'ai_classify',
  'match_reply',
  'repeat',
  'collect',
  'skill',
  'action',
  // Lembrete interno (#1540): grava `crm_tasks` e NÃO envia mensagem.
  'internal_task',
  // #2065: dois tipos de ACAO que não falam com o cliente — o fluxo deixa de
  // só mandar mensagem.
  'move_lead',
  'edit_lead_tag',
  'end',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Named branches (graph v2) */

/** The catch-all output every node has. Spelled `{ type: 'always' }` on the wire — never as a `branch`. */
export const FALLBACK_BRANCH_ID = 'else';
/** `ai_classify` grace timeout expired without a classification. */
export const NO_REPLY_BRANCH_ID = 'no_reply';
/** The two outputs of a `condition` node evaluating its checks together (`branching: 'combined'`). */
export const CONDITION_TRUE_BRANCH_ID = 'true';
export const CONDITION_FALSE_BRANCH_ID = 'false';
/** Saída do `repeat` enquanto ainda faltam voltas. */
export const REPEAT_BODY_BRANCH_ID = 'body';
/** Saída do `repeat` quando o contador chegou a zero. */
export const REPEAT_DONE_BRANCH_ID = 'done';

/** Branch ids the contract owns — a user-declared branch may not claim one. */
export const RESERVED_BRANCH_IDS = [
  FALLBACK_BRANCH_ID,
  NO_REPLY_BRANCH_ID,
  CONDITION_TRUE_BRANCH_ID,
  CONDITION_FALSE_BRANCH_ID,
  REPEAT_BODY_BRANCH_ID,
  REPEAT_DONE_BRANCH_ID,
] as const;

/** Id of a branch the user declared (a check, an AI class) — opaque, stable across renames. */
export const declaredBranchIdSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((id) => !(RESERVED_BRANCH_IDS as readonly string[]).includes(id), {
    message: `branch id is reserved: ${RESERVED_BRANCH_IDS.join(', ')}`,
  });

/** Id an edge may reference. Excludes the fallback, which has exactly one spelling: `{ type: 'always' }`. */
export const edgeBranchIdSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((id) => id !== FALLBACK_BRANCH_ID, {
    message: `the fallback branch "${FALLBACK_BRANCH_ID}" is spelled { type: 'always' } on an edge`,
  });

/** O horário em que uma espera fixa pode terminar (`wait.ate_o_horario`). */
export const horarioDaEsperaSchema = z.strictObject({
  start: z.string().max(5),
  end: z.string().max(5),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7),
});

/** Wait node configuration schema. */
export const waitConfigSchema = z
  .discriminatedUnion('mode', [
    z.strictObject({
      mode: z.literal('fixed'),
      duration_ms: z.number().int().min(300_000).max(7_776_000_000),
      /** A espera NÃO é encurtada nem cancelada quando o contato manda mensagem. */
      immune_to_reply: z.boolean().optional(),
      /**
       * A espera só TERMINA dentro deste horário (dias + horas, no fuso da
       * organização).
       */
      ate_o_horario: horarioDaEsperaSchema.optional(),
    }),
    z.strictObject({
      mode: z.literal('smart'),
      min_ms: z.number().int().min(300_000),
      max_ms: z.number().int().max(7_776_000_000),
      guidance: z.string().max(500).optional(),
    }),
  ])
  .refine((c) => c.mode !== 'smart' || c.min_ms <= c.max_ms, {
    message: 'min_ms must be <= max_ms',
    path: ['min_ms'],
  });

/** A declared output of an `ai_classify` node: opaque id + the class name the LLM is asked to pick. */
export const aiClassBranchSchema = z.strictObject({
  id: declaredBranchIdSchema,
  label: z.string().min(1).max(40),
});

export type AiClassBranch = z.infer<typeof aiClassBranchSchema>;

/** Declared output of a `match_reply` node: opaque id + the text rule (no LLM). */
export const matchReplyBranchSchema = z.strictObject({
  id: declaredBranchIdSchema,
  label: z.string().min(1).max(40),
  op: z.enum(['eq', 'contains']),
  pattern: z.string().min(1).max(200),
});

export type MatchReplyBranch = z.infer<typeof matchReplyBranchSchema>;

/**
 * Where to write the contact's reply. `{{volta}}` in a custom key is replaced
 * with the current `repeat` index when the node sits inside a loop.
 */
export const replySaveToSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('contact_name') }),
  z.strictObject({
    kind: z.literal('lead_custom'),
    key: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z][a-z0-9_{}]*$/i, 'Use letters, numbers, underscore or {{volta}}'),
  }),
]);
export type ReplySaveTo = z.infer<typeof replySaveToSchema>;

/** O que fazer quando o destino de `save_to` já tem valor (captação, ficha…). */
export const ifExistsSchema = z.enum(["skip", "overwrite", "confirm"]);
export type IfExists = z.infer<typeof ifExistsSchema>;

/**
 * Text-match node: parks in `waiting_reply` like `ai_classify`, then routes on
 * the last inbound body without calling a model. v2 `branches` only.
 */
export const matchReplyConfigSchema = z
  .strictObject({
    branches: z.array(matchReplyBranchSchema).min(1).max(8),
    grace_timeout_ms: z.number().int().min(900_000),
    save_to: replySaveToSchema.optional(),
    if_exists: ifExistsSchema.optional(),
  })
  .refine((c) => new Set(c.branches.map((b) => b.id)).size === c.branches.length, {
    message: "branches[].id must be unique within the node",
    path: ["branches"],
  });

/**
 * Repete o caminho `body` N vezes, onde N vem da última resposta do contato
 * (um número, ou palavras tipo "nenhum"/"dois"), limitado por `max_count`. …
 */
export const repeatConfigSchema = z.strictObject({
  max_count: z.number().int().min(1).max(20),
});

/**
 * AI classification node configuration.
 * Classifies incoming messages into one of several predefined classes.
 */
export const aiClassifyConfigSchema = z
  .strictObject({
    classes: z
      .array(z.string().min(1).max(40))
      .min(1)
      .max(8),
    branches: z.array(aiClassBranchSchema).min(1).max(8).optional(),
    grace_timeout_ms: z.number().int().min(900_000), // 15 min minimum
    target: z.enum(['last_reply', 'summary']).default('last_reply'),
    hint: z.string().max(500).optional(),
  })
  .refine((c) => !c.branches || new Set(c.branches.map((b) => b.id)).size === c.branches.length, {
    message: 'branches[].id must be unique within the node',
    path: ['branches'],
  })
  .refine(
    (c) =>
      !c.branches ||
      (c.branches.length === c.classes.length &&
        c.branches.every((b, i) => b.label === c.classes[i])),
    {
      message: 'classes must mirror branches[].label in the same order (branches is the source of truth)',
      path: ['classes'],
    }
  );

/**
 * #4429 — quantas redações EXTRAS um passo de texto aceita (além do `body`).
 * Teto de configuração, e não de motor:
 */
export const MAX_VARIACOES_DO_PASSO = 5;

/** Action node configuration schema. - text: */
export const actionConfigSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('text'),
    body: z.string().min(1).max(4000),
    /** #4429 — OUTRAS REDAÇÕES DO MESMO PASSO. */
    variacoes: z.array(z.string().trim().min(1).max(4000)).max(MAX_VARIACOES_DO_PASSO).optional(),
    /** #2734 — MÍDIA OPCIONAL (imagem, vídeo, áudio ou documento, #2972) por URL. */
    media_url: z.string().url().max(2000).optional(),
  }),
  z.strictObject({
    mode: z.literal('ai_message'),
    prompt_hint: z.string().min(1).max(1000),
    fallback_template_id: z.string().uuid().optional(),
  }),
  z.strictObject({
    mode: z.literal('template'),
    template_id: z.string().uuid(),
    /** De onde sai cada variável (`{{1}}`, `{{2}}`…) de um modelo APROVADO: */
    template_values: variaveisDoModeloSchema.optional(),
  }),
]);

/**
 * Internal task node configuration (#1540) — os MESMOS campos da ação de
 * automação `create_task`, de propósito:
 */
export const internalTaskConfigSchema = z.strictObject({
  /** Título com `{{lead.title}}` e `{{contact.name}}`. */
  titulo: z.string().min(1).max(200),
  /** De quantos dias o prazo cai a partir do disparo. */
  vence_em_dias: z.number().int().min(0).max(365),
  atribuir_a: z.union([
    z.literal('dono_do_lead'),
    z.strictObject({ usuario_id: z.string().uuid() }),
  ]),
  prioridade: z.enum(PRIORIDADES_DA_TAREFA),
});

/** Nó `move_lead` (#2065) — mover o card para outra etapa do MESMO funil. */
export const moveLeadConfigSchema = z.strictObject({
  stage_id: z.string().max(64),
  lost_reason: z.string().max(500).optional(),
});

/**
 * Nó `edit_lead_tag` (#2065) — grava tag no lead, o merge idempotente da ação
 * `add_tag` do motor de automação (`lib/automation/actions/add-tag.ts`), com os …
 */
export const editLeadTagConfigSchema = z.strictObject({
  tags: z
    .array(z.string().max(60, "Tag too long: at most 60 characters."))
    .max(10, "At most 10 tags per box."),
});

/**
 * One rule of a `condition` node. In `branching: 'per_check'` it IS a branch,
 * so it carries the stable id an edge references and the label the handle shows …
 */
export const conditionCheckSchema = z
  .strictObject({
    id: declaredBranchIdSchema.optional(),
    label: z.string().min(1).max(60).optional(),
    field: z.enum([
      'lead_stage',
      'tag',
      'steps_taken',
      'last_outcome',
      // Data relativa sobre um campo personalizado do negócio — ver
      // `condicao-por-data.ts`.
      'lead_date',
    ]),
    op: z.enum(['eq', 'neq', 'gte', 'lte', 'contains', ...OPS_DE_DATA]),
    value: z.union([z.string(), z.number()]),
    /**
     * A chave em `crm_leads.custom_fields` que a regra lê (ex.: `fim_teste`).
     * Só `lead_date` usa, e para ele é OBRIGATÓRIA no PUBLISH:
     */
    key: z.string().max(60, 'Field name too long: at most 60 characters.').optional(),
  })
  // ⚠️ `key` VAZIA PASSA AQUI, de propósito, e isso foi achado pela prova de
  // tela. O rascunho é validado SÓ estruturalmente — a mesma razão pela qual
  // `move_lead.stage_id` e `edit_lead_tag.tags` aceitam vazio: quem escolhe o
  // campo de data ainda não digitou o nome dele, e o painel grava a cada
  // tecla (`commit` → `safeParse`). Exigir a chave aqui fazia aparecer um erro
  // no instante em que a pessoa escolhia «Data de um campo do negócio», antes
  // de ela ter chance de preencher — e a regra nem era persistida, então o nó
  // continuava com a regra ANTERIOR enquanto a tela mostrava a nova.
  //
  // Quem exige é o publish (`campo_de_data_ausente` em `validate-publish.ts`),
  // como exige etapa de destino e tag. O mesmo vale para o prazo: limpar o
  // campo para redigitar passa por um valor vazio, e o publish é que recusa
  // (`check_value_not_number`).
  .refine((c) => c.field !== 'lead_date' || ehOpDeData(c.op), {
    message: `a date rule uses ${OPS_DE_DATA.join(' ou ')}`,
    path: ['op'],
  })
  .refine((c) => c.field === 'lead_date' || !ehOpDeData(c.op), {
    message: 'passou_ha and falta_para only exist for date rules',
    path: ['op'],
  });

export type ConditionCheck = z.infer<typeof conditionCheckSchema>;

/**
 * Condition node configuration.
 * Evaluates multiple checks against lead state using boolean logic.
 */
export const conditionConfigSchema = z
  .strictObject({
    combinator: z.enum(['and', 'or']).default('and'),
    branching: z.enum(['combined', 'per_check']).optional(),
    checks: z.array(conditionCheckSchema).min(1).max(10),
  })
  .refine(
    (c) => {
      const ids = c.checks.flatMap((chk) => (chk.id === undefined ? [] : [chk.id]));
      return new Set(ids).size === ids.length;
    },
    { message: 'checks[].id must be unique within the node', path: ['checks'] }
  )
  .refine((c) => c.branching !== 'per_check' || c.checks.every((chk) => chk.id !== undefined), {
    message: "branching 'per_check' requires an id on every check — it is what the edge references",
    path: ['checks'],
  });

/** Collect node (`collect`) — uma pergunta do fluxo de ATENDIMENTO. */
/**
 * `cpf` (PR 2 do port): o número confere pelo dígito verificador (mod-11 da
 * Receita) antes de ser aceito — na prova prática, um CPF com dígito errado foi …
 */
export const contactFlowFieldTypeSchema = z.enum(['text', 'number', 'date', 'boolean', 'select', 'cpf']);
export type ContactFlowFieldType = z.infer<typeof contactFlowFieldTypeSchema>;

export const collectConfigSchema = z
  .strictObject({
    key: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z][a-z0-9_]*$/, 'Use lowercase letters, numbers and underscore'),
    label: z.string().min(1).max(80),
    type: contactFlowFieldTypeSchema.default('text'),
    required: z.boolean().default(true),
    /**
     * Permite o cliente CORRIGIR o dado a qualquer momento: com `true` (padrão),
     * uma nova informação sobrescreve a anterior.
     */
    permite_correcao: z.boolean().default(true),
    options: z.array(z.string().min(1).max(80)).max(20).optional(),
    /** Texto sugerido da pergunta; o agente pode reescrever (checklist guiado pela IA). */
    question: z.string().max(400).optional(),
    /**
     * ONDE A RESPOSTA É GRAVADA (#3363): `contato` em `contacts.custom_fields`
     * (o caminho de sempre) ou `negocio` no card aberto do contato …
     */
    destino: z.enum(['contato', 'negocio']).optional(),
  })
  .refine((c) => c.type !== 'select' || (c.options?.length ?? 0) > 0, {
    message: 'type "select" requires at least one option',
    path: ['options'],
  });

/** O destino da gravação de UMA pergunta (#3363) — ausência no grafo = `contato`. */
export type DestinoDaResposta = NonNullable<z.infer<typeof collectConfigSchema>['destino']>;

/** Skill node (`skill`) — puxa uma skill instalada em paralelo ao passo do fluxo. */
export const skillConfigSchema = z.strictObject({
  skill_name: z.string().min(1).max(80),
});

/**
 * Ação ao finalizar um fluxo de atendimento — "quando finaliza, chama qual skill
 * ou manda pra IA". Opcional para não quebrar grafos existentes;
 */
export const endFinishSchema = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('nada') }),
  z.strictObject({ tipo: z.literal('ia'), prompt: z.string().max(1000).optional() }),
  z.strictObject({ tipo: z.literal('skill'), skill_name: z.string().min(1).max(80) }),
  /**
   * Encadeia a venda: ao concluir, o motor inicia OUTRO fluxo de atendimento
   * (`fluxo` = id do `followup_flow_pointers`).
   */
  z.strictObject({ tipo: z.literal('proximo_fluxo'), fluxo: z.string().min(1).max(80) }),
]);
export type EndFinish = z.infer<typeof endFinishSchema>;

/**
 * End node configuration.
 * Marks the conclusion of a flow with an outcome.
 */
export const endConfigSchema = z.strictObject({
  outcome: z.enum(['converted', 'exhausted', 'custom']),
  note: z.string().max(200).optional(),
  ao_finalizar: endFinishSchema.optional(),
});

/**
 * Flow node schema — discriminated union based on node type.
 * Each node type has its specific config schema.
 */
export const flowNodeSchema = z.discriminatedUnion('type', [
  // Trigger node: entry point, no config
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('trigger'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: z.strictObject({}),
  }),
  // Wait node: pauses flow for a duration
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('wait'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: waitConfigSchema,
  }),
  // Condition node: branches flow based on criteria
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('condition'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: conditionConfigSchema,
  }),
  // AI Classify node: classifies messages
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('ai_classify'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: aiClassifyConfigSchema,
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('match_reply'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: matchReplyConfigSchema,
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('repeat'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: repeatConfigSchema,
  }),
  // Collect node: uma pergunta do fluxo de atendimento (coleta um campo)
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('collect'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: collectConfigSchema,
  }),
  // Skill node: puxa uma skill instalada em paralelo ao passo
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('skill'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: skillConfigSchema,
  }),
  // Action node: sends a message
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('action'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: actionConfigSchema,
  }),
  // Internal task node (#1540): creates a CRM task, never sends a message
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('internal_task'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: internalTaskConfigSchema,
  }),
  // Nó de ação (#2065): move o card para outra etapa do funil
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('move_lead'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: moveLeadConfigSchema,
  }),
  // Nó de ação (#2065): grava tag no lead, sem mensagem
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('edit_lead_tag'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: editLeadTagConfigSchema,
  }),
  // End node: terminal state
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('end'),
    label: z.string().min(1).max(60),
    position: z.strictObject({
      x: z.number(),
      y: z.number(),
    }),
    config: endConfigSchema,
  }),
]);

export type FlowNode = z.infer<typeof flowNodeSchema>;

/**
 * Flow edge schema — connection between nodes.
 * Includes condition to determine when edge is traversed.
 */
export const flowEdgeSchema = z.strictObject({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  priority: z.number().int().default(0),
  condition: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('always') }),
    z.strictObject({
      type: z.literal('class_match'),
      value: z.string(), // e.g., 'hot', 'cold', 'no_reply'
    }),
    z.strictObject({
      type: z.literal('cond_result'),
      value: z.boolean(),
    }),
    z.strictObject({
      type: z.literal('branch'),
      branch_id: edgeBranchIdSchema,
    }),
  ]),
});

export type FlowEdge = z.infer<typeof flowEdgeSchema>;
export type FlowEdgeCondition = FlowEdge['condition'];

/**
 * Configurações do fluxo (nível do grafo, não de um nó). Opcional: um grafo
 * antigo sem `settings` continua válido e cai nos defaults.
 */
export const flowSettingsSchema = z.strictObject({
  /**
   * Quantas vezes uma pergunta pode ser feita SEM resposta antes de ser
   * encerrada como não respondida (deixa de ser feita e não bloqueia a …
   */
  max_tentativas_pergunta: z.number().int().min(1).max(10).default(3),
  /**
   * Palavras/expressões que LIGAM este fluxo: quando a mensagem do cliente
   * contém uma delas, o MOTOR inicia o fluxo (entrada por gatilho, sem depender …
   */
  gatilhos: z.array(z.string().min(1).max(60)).max(30).optional(),
  /**
   * As ETAPAS DO FUNIL que LIGAM este roteiro: quando o card do contato está
   * numa delas, o MOTOR começa o roteiro no próximo turno daquela conversa …
   */
  etapas_do_funil: z.array(z.string().min(1).max(64)).max(30).optional(),
  /**
   * Em quantas horas SEM mensagem do cliente o roteiro em andamento expira
   * (0397, `fn_encerrar_roteiros_vencidos`). Ausente = 72 h.
   */
  expira_em_horas: z.number().int().min(1).max(720).optional(),
  /**
   * O roteiro pode começar de novo para um cliente que JÁ o concluiu (#1130,
   * decisão do doc 69: cada roteiro escolhe). Ausente = NÃO recomeça:
   */
  pode_recomecar: z.boolean().optional(),
  /** SOMENTE INTERNO (#1540): o fluxo inteiro não fala com o cliente. */
  somente_interno: z.boolean().optional(),
});
export type FlowSettings = z.infer<typeof flowSettingsSchema>;

/**
 * Complete flow graph schema.
 * Contains nodes and edges defining the flow automation.
 */
export const flowGraphSchema = z
  .strictObject({
    nodes: z.array(flowNodeSchema).min(2).max(60),
    edges: z.array(flowEdgeSchema).max(120),
    settings: flowSettingsSchema.optional(),
  })
  .superRefine((grafo, ctx) => {
    const idsDeNo = new Set<string>();
    grafo.nodes.forEach((no, i) => {
      if (idsDeNo.has(no.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `repeated node id: "${no.id}"`,
          path: ['nodes', i],
        });
      }
      idsDeNo.add(no.id);
    });

    const idsDeAresta = new Set<string>();
    grafo.edges.forEach((aresta, i) => {
      if (idsDeAresta.has(aresta.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `repeated edge id: "${aresta.id}"`,
          path: ['edges', i],
        });
      }
      idsDeAresta.add(aresta.id);

      if (!idsDeNo.has(aresta.source)) {
        ctx.addIssue({
          code: 'custom',
          message: `edge "${aresta.id}" points to a nonexistent node: "${aresta.source}"`,
          path: ['edges', i],
        });
      }
      if (!idsDeNo.has(aresta.target)) {
        ctx.addIssue({
          code: 'custom',
          message: `edge "${aresta.id}" points to a nonexistent node: "${aresta.target}"`,
          path: ['edges', i],
        });
      }
    });
  });

export type FlowGraph = z.infer<typeof flowGraphSchema>;

/** Branch resolution — the single reader of the storage dialect */

/** What branch resolution actually reads off a node: its type and its config. */
export type BranchableNode = {
  [K in NodeType]: Pick<Extract<FlowNode, { type: K }>, 'type' | 'config'>;
}[NodeType];

/** `fallback` is the mandatory catch-all: exactly one per node, never deletable in the builder. */
export type FlowBranchKind = 'match' | 'fallback';

export type FlowBranch = {
  /** Stable within the node. Reserved ids are contract-owned; the rest come from the user's config. */
  id: string;
  /**
   * Text that is ALREADY decided: what the user typed (the rule's label, the
   * class name) or a fixed term of the contract.
   */
  label: string | null;
  /** The rule behind a `per_check` branch, so the vocabulary can phrase it. `null` on every other branch. */
  check: ConditionCheck | null;
  kind: FlowBranchKind;
  /** The condition an edge leaving through this branch must carry — canonical for THIS node's dialect. */
  condition: FlowEdgeCondition;
};

/** Nó de saída ÚNICA: a aresta sai por ali sempre, e é isso que o rótulo diz. */
const FALLBACK_ALWAYS_LABEL = 'Always';
/**
 * Nó que JÁ tem saídas específicas. O motor só usa esta aresta quando nenhuma
 * outra serve (`selectEdge`, node-handlers), e nunca manda o lead por duas ao …
 */
const FALLBACK_OTHERS_LABEL = 'Other cases';
/** O mesmo escape num nó cujas saídas são REGRAS: "o resto", dito com a palavra das regras. */
const FALLBACK_NONE_LABEL = 'None of them';
const NO_REPLY_LABEL = 'No response';

function fallbackBranch(label: string): FlowBranch {
  return {
    id: FALLBACK_BRANCH_ID,
    label,
    check: null,
    kind: 'fallback',
    condition: { type: 'always' },
  };
}

/**
 * Every output of `node`, in the order the builder should draw the handles,
 * with the mandatory fallback last.
 */
export function nodeBranches(node: BranchableNode): FlowBranch[] {
  switch (node.type) {
    case 'condition': {
      if (node.config.branching === 'per_check') {
        const branches: FlowBranch[] = node.config.checks.flatMap((check) =>
          check.id === undefined
            ? [] // unreachable for a parsed config: 'per_check' refines every check to have an id
            : [
                {
                  id: check.id,
                  label: check.label ?? null, // null: o vocabulário monta a frase a partir de `check`
                  check,
                  kind: 'match' as const,
                  condition: { type: 'branch' as const, branch_id: check.id },
                },
              ]
        );
        return [...branches, fallbackBranch(FALLBACK_NONE_LABEL)];
      }
      return [
        {
          id: CONDITION_TRUE_BRANCH_ID,
          label: 'Yes',
          check: null,
          kind: 'match',
          condition: { type: 'cond_result', value: true },
        },
        {
          id: CONDITION_FALSE_BRANCH_ID,
          label: 'No',
          check: null,
          kind: 'match',
          condition: { type: 'cond_result', value: false },
        },
        fallbackBranch(FALLBACK_OTHERS_LABEL),
      ];
    }

    case 'ai_classify': {
      const declared = node.config.branches;
      const classBranches: FlowBranch[] = declared
        ? declared.map((b) => ({
            id: b.id,
            label: b.label,
            check: null,
            kind: 'match' as const,
            condition: { type: 'branch' as const, branch_id: b.id },
          }))
        : node.config.classes.map((cls) => ({
            id: cls, // v1: the class string is its own branch id
            label: cls,
            check: null,
            kind: 'match' as const,
            condition: { type: 'class_match' as const, value: cls },
          }));
      return [
        ...classBranches,
        {
          id: NO_REPLY_BRANCH_ID,
          label: NO_REPLY_LABEL,
          check: null,
          kind: 'match',
          condition: declared
            ? { type: 'branch', branch_id: NO_REPLY_BRANCH_ID }
            : { type: 'class_match', value: NO_REPLY_BRANCH_ID },
        },
        fallbackBranch(FALLBACK_OTHERS_LABEL),
      ];
    }

    case 'match_reply': {
      const classBranches: FlowBranch[] = node.config.branches.map((b) => ({
        id: b.id,
        label: b.label,
        check: null,
        kind: 'match' as const,
        condition: { type: 'branch' as const, branch_id: b.id },
      }));
      return [
        ...classBranches,
        {
          id: NO_REPLY_BRANCH_ID,
          label: NO_REPLY_LABEL,
          check: null,
          kind: 'match',
          condition: { type: 'branch', branch_id: NO_REPLY_BRANCH_ID },
        },
        fallbackBranch(FALLBACK_OTHERS_LABEL),
      ];
    }

    case 'repeat':
      return [
        {
          id: REPEAT_BODY_BRANCH_ID,
          label: 'Next round',
          check: null,
          kind: 'match',
          condition: { type: 'branch', branch_id: REPEAT_BODY_BRANCH_ID },
        },
        {
          id: REPEAT_DONE_BRANCH_ID,
          label: 'Ended',
          check: null,
          kind: 'match',
          condition: { type: 'branch', branch_id: REPEAT_DONE_BRANCH_ID },
        },
        fallbackBranch(FALLBACK_OTHERS_LABEL),
      ];

    default:
      return [fallbackBranch(FALLBACK_ALWAYS_LABEL)];
  }
}

/**
 * Which branch of `source` an edge condition serves, or `null` when it names
 * nothing on that node (a rule deleted while an edge still pointed at it …
 */
export function branchIdForCondition(
  source: BranchableNode | undefined,
  condition: FlowEdgeCondition
): string | null {
  if (condition.type === 'always') return FALLBACK_BRANCH_ID;
  if (source === undefined) {
    return condition.type === 'branch'
      ? condition.branch_id
      : condition.type === 'class_match'
        ? condition.value
        : condition.value
          ? CONDITION_TRUE_BRANCH_ID
          : CONDITION_FALSE_BRANCH_ID;
  }

  const branches = nodeBranches(source);
  if (condition.type === 'branch') {
    return branches.some((b) => b.id === condition.branch_id) ? condition.branch_id : null;
  }
  if (condition.type === 'class_match') {
    // v1 spelling: the value is the branch id on a v1 node and the LABEL on a v2 one.
    const byId = branches.find((b) => b.id === condition.value);
    if (byId) return byId.id;
    const byLabel = branches.find((b) => b.kind === 'match' && b.label === condition.value);
    return byLabel?.id ?? null;
  }
  const id = condition.value ? CONDITION_TRUE_BRANCH_ID : CONDITION_FALSE_BRANCH_ID;
  return branches.some((b) => b.id === id) ? id : null;
}

/** The condition an edge must carry to leave `node` through `branchId` — `null` if no such branch. */
export function conditionForBranch(node: BranchableNode, branchId: string): FlowEdgeCondition | null {
  return nodeBranches(node).find((b) => b.id === branchId)?.condition ?? null;
}
