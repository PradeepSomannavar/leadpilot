/** Zod schemas for `/api/v1/leads/*` endpoints (EPIC-04 waves 1-3). */
import { z } from "zod";

/**
 * Accept either ISO 8601 (e.g. "2026-04-29T03:15:54.000Z") or Postgres-style
 * timestamptz (e.g.
 */
const flexibleTimestamp = z
  .string()
  .min(10)
  .refine((s) => !Number.isNaN(Date.parse(s)), "expected_updated_at must be a valid timestamp");

export const moveLeadSchema = z.object({
  stage_id: z.string().uuid(),
  /** A POSIÇÃO É OPCIONAL (#4151). */
  position_in_stage: z.number().finite().optional(),
  expected_updated_at: flexibleTimestamp,
  /**
   * O motivo da perda, quando a etapa de destino é de perda (issue #917). É o
   * caminho do ARRASTO:
   */
  lost_reason: z.string().max(500).optional(),
  /**
   * O motivo do ganho, quando a etapa de destino fecha o negócio como ganho
   * (issue #1536). Espelho do `lost_reason`:
   */
  won_reason: z.string().max(500).optional(),
  /** Os campos que o diálogo de "campos obrigatórios" coletou (issue #1536). */
  custom_fields: z.record(z.string(), z.unknown()).optional(),
});
export type MoveLeadInput = z.infer<typeof moveLeadSchema>;

/** cloneLeadSchema → POST /api/v1/leads/[id]/clone (P-01). */
export const cloneLeadSchema = z.object({
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid().optional(),
  lost_reason: z.string().min(1).max(500).optional(),
});
export type CloneLeadInput = z.infer<typeof cloneLeadSchema>;

export const winLeadSchema = z.object({}).passthrough();
export type WinLeadInput = z.infer<typeof winLeadSchema>;

/**
 * Canonical lost reasons enforced by DB trigger fn_validate_lost_reason_required.
 * Pipeline.settings.lost_reasons (jsonb array) can extend this list per-tenant.
 */
export const CANONICAL_LOST_REASONS = [
  "requested_by_customer",
  "price",
  "no_response",
  "product_unavailable",
  "cancelled_by_store",
  "cancelled_by_customer",
  "payment_failed",
  "other",
  /**
   * Motivo do SISTEMA, não da lista do operador: é com ele que a troca de funil
   * encerra a origem (`lib/leads/motivo-da-perda.ts`, `MOTIVO_DA_TRANSFERENCIA`) …
   */
  "moved_to_another_pipeline",
  /**
   * Motivo do SISTEMA para quem respondeu PARAR (#2049, migration 0513): a
   * ingestão fecha sozinha todo negócio aberto do contato com ele.
   */
  "opted_out_of_messages",
] as const;

/** O rótulo legível de cada motivo canônico (em pt-BR; a tela passa por `t()`). */
export const ROTULO_DO_MOTIVO_CANONICO: Record<(typeof CANONICAL_LOST_REASONS)[number], string> = {
  requested_by_customer: "Customer requested cancellation",
  price: "Price",
  no_response: "No response from customer",
  product_unavailable: "Product unavailable",
  cancelled_by_store: "Canceled by store",
  cancelled_by_customer: "Canceled by customer",
  payment_failed: "Payment failed",
  other: "Other reason",
  moved_to_another_pipeline: "Moved to another pipeline",
  opted_out_of_messages: "Asked not to receive messages",
};

/** O rótulo pt-BR do motivo: o do canônico, ou o próprio texto do motivo do funil. */
export function rotuloDoMotivoDePerda(motivo: string): string {
  return (ROTULO_DO_MOTIVO_CANONICO as Record<string, string | undefined>)[motivo] ?? motivo;
}
export type CanonicalLostReason = (typeof CANONICAL_LOST_REASONS)[number];

/**
 * As categorias com que o relatório "Perdas" e o filtro do quadro agrupam
 * (issue #1537).
 */
export const CATEGORIAS_DE_PERDA = ["Client", "Concorrência", "Mérito", "Nós", "Ausência"] as const;
export type CategoriaDePerda = (typeof CATEGORIAS_DE_PERDA)[number];

/**
 * O teto de uma categoria (`settings.lost_reason_categories`, #4437) e o de
 * quantas o funil declara.
 */
export const MAX_CARACTERES_DA_CATEGORIA_DE_PERDA = 40;
/** Acima disso a tela de categorias não é lista, é rolagem — o mesmo espírito do teto de motivos. */
export const MAX_CATEGORIAS_DE_PERDA = 30;

/**
 * A categoria PADRÃO de cada motivo canônico (issue #1537): o motivo já nasce
 * agrupado sem que ninguém cadastre nada, e o funil pode SOBRESCREVER gravando …
 */
export const CATEGORIA_PADRAO_DO_MOTIVO: Partial<Record<CanonicalLostReason, CategoriaDePerda>> = {
  requested_by_customer: "Client",
  opted_out_of_messages: "Client",
  cancelled_by_customer: "Client",
  payment_failed: "Client",
  price: "Nós",
  product_unavailable: "Nós",
  cancelled_by_store: "Nós",
  no_response: "Ausência",
};

/** A categoria de um valor gravado em `lost_reason`, se o produto tem uma. */
export function categoriaPadraoDoMotivo(valor: string): CategoriaDePerda | undefined {
  return CATEGORIA_PADRAO_DO_MOTIVO[valor.trim() as CanonicalLostReason];
}

/**
 * loseLeadSchema accepts canonical reasons OR any string (pipeline-extended).
 * The server-side DB trigger is the source of truth;
 */
export const loseLeadSchema = z.object({
  lost_reason: z.string().min(1, "lost_reason is required").max(500),
});
export type LoseLeadInput = z.infer<typeof loseLeadSchema>;

/**
 * createLeadSchema → POST /api/v1/leads
 * Status, source_metadata, position_in_stage are server-managed.
 */
export const createLeadSchema = z.object({
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid(),
  title: z.string().min(2).max(200),
  description: z.string().max(2000).nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  value_cents: z.coerce.number().int().nonnegative().nullable().optional(),
  /** O VALOR RECORRENTE, ao lado do valor único (fatia 1 da #3602). */
  recurring_value_cents: z.coerce.number().int().nonnegative().nullable().optional(),
  /**
   * A periodicidade. `literal("monthly")` e não `z.string()`: a v1 conhece UMA,
   * e aceitar texto livre deixaria "yearly" gravado sem nenhuma régua que o …
   */
  recurring_period: z.literal("monthly").nullable().optional(),
  /**
   * A duração em meses; ausente/nula = sem prazo. Zero não é "sem prazo" — é
   * contrato que não dura nada, e quem divide pelo prazo dividiria por ele.
   */
  recurring_months: z.coerce.number().int().min(1).max(600).nullable().optional(),
  /** Sem `default`, e isso É o conserto. */
  currency: z.string().length(3).optional(),
  owner_user_id: z.string().uuid().nullable().optional(),
  /** Dono agente já na criação (0070) — mesma regra do update: os dois é 422. */
  owner_agent_id: z.string().uuid().nullable().optional(),
  expected_close_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  tags: z.array(z.string()).default([]),
  source: z.string().min(1).default("manual"),
  /**
   * Os campos personalizados JÁ PREENCHIDOS no formulário de criação (issue
   * #3038).
   */
  custom_fields: z.record(z.string(), z.unknown()).optional(),
});
export type CreateLeadInput = z.infer<typeof createLeadSchema>;

/**
 * updateLeadSchema → PATCH /api/v1/leads/[id]
 * Stage/pipeline transitions go through /move /win /lose endpoints.
 */
export const updateLeadSchema = z.object({
  title: z.string().min(2).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  value_cents: z.coerce.number().int().nonnegative().nullable().optional(),
  /** O VALOR RECORRENTE, ao lado do valor único (fatia 1 da #3602). */
  recurring_value_cents: z.coerce.number().int().nonnegative().nullable().optional(),
  /**
   * A periodicidade. `literal("monthly")` e não `z.string()`: a v1 conhece UMA,
   * e aceitar texto livre deixaria "yearly" gravado sem nenhuma régua que o …
   */
  recurring_period: z.literal("monthly").nullable().optional(),
  /**
   * A duração em meses; ausente/nula = sem prazo. Zero não é "sem prazo" — é
   * contrato que não dura nada, e quem divide pelo prazo dividiria por ele.
   */
  recurring_months: z.coerce.number().int().min(1).max(600).nullable().optional(),
  currency: z.string().length(3).optional(),
  owner_user_id: z.string().uuid().nullable().optional(),
  /**
   * Dono agente (0070). Exclusivo com owner_user_id — mandar os dois não-nulos
   * é 422. `owner_kind` NÃO entra aqui:
   */
  owner_agent_id: z.string().uuid().nullable().optional(),
  expected_close_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  tags: z.array(z.string()).optional(),
  custom_fields: z.record(z.string(), z.unknown()).optional(),
});
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;

export const bulkLeadActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("move"),
    lead_ids: z.array(z.string().uuid()).min(1).max(50),
    // Sem `position_in_stage`: quem posiciona o lote é o banco
    // (`fn_mover_leads_em_lote`, migration 0209), porque N cards precisam de N …
    params: z.object({
      stage_id: z.string().uuid(),
      /** O motivo da perda, quando a etapa de destino é de perda (issue #917): */
      lost_reason: z.string().max(500).optional(),
    }),
  }),
  z.object({
    action: z.literal("assign"),
    lead_ids: z.array(z.string().uuid()).min(1).max(50),
    params: z.object({ owner_user_id: z.string().uuid().nullable() }),
  }),
  z.object({
    action: z.literal("tag"),
    lead_ids: z.array(z.string().uuid()).min(1).max(50),
    params: z.object({
      add: z.array(z.string()).optional(),
      remove: z.array(z.string()).optional(),
    }),
  }),
  z.object({
    action: z.literal("delete"),
    lead_ids: z.array(z.string().uuid()).min(1).max(50),
    params: z.object({}).optional(),
  }),
]);
export type BulkLeadActionInput = z.infer<typeof bulkLeadActionSchema>;


/** retomarLeadSchema → POST /api/v1/leads/{id}/retomar (issue #1538). */
export const retomarLeadSchema = z.object({
  stage_id: z.string().uuid().optional(),
});
export type RetomarLeadBody = z.infer<typeof retomarLeadSchema>;
