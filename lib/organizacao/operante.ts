/**
 * "ORG OPERANTE" — a régua ÚNICA de "esta empresa pode operar?"
 * (docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md §4).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";

export const STATUS_OPERANTE = "active" as const;

/** Por que a organização está suspensa. Par de `organizations_suspended_kind_check` (0501). */
export const TIPOS_DE_SUSPENSAO = ["administrativa", "cobranca"] as const;
export type TipoDeSuspensao = (typeof TIPOS_DE_SUSPENSAO)[number];

export function ehOperante(status: string | null | undefined): boolean {
  return status === STATUS_OPERANTE;
}

/**
 * A organização está SUSPENSA (e não só "parada"): `redacted`/`archived` também não
 * operam, mas não são suspensões.
 */
export function estaSuspensa(status: string | null | undefined): boolean {
  return status === "suspended";
}

/**
 * Por que a organização está suspensa, ou `null` quando ela não está suspensa
 * (inclusive redigida ou arquivada com o tipo residual).
 */
export function tipoDaSuspensao(
  status: string | null | undefined,
  kind: string | null | undefined,
): TipoDeSuspensao | null {
  if (!estaSuspensa(status)) return null;
  return kind === "cobranca" ? "cobranca" : "administrativa";
}

/**
 * A organização não opera. `ApiError` 403 `org_suspended`: a rota /messages o
 * traduz em resposta (app/api/v1/messages/route.ts) e o agent-worker cancela sem …
 */
export class OrgNaoOperanteError extends ApiError {
  readonly terminal = true as const;
  constructor(
    readonly organizationId: string,
    readonly orgStatus: string | null = null,
  ) {
    super(403, "org_suspended", undefined, "", "This company's account is suspended.");
    this.name = "OrgNaoOperanteError";
  }
}

/** Ids das orgs NÃO operantes, para excluir de varreduras (crons, workers). Erro de leitura lança. */
export async function idsDeOrgsParadas(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin.from("organizations").select("id").neq("status", STATUS_OPERANTE);
  if (error) throw new Error(`idsDeOrgsParadas: ${error.message}`);
  return ((data ?? []) as Array<{ id: string }>).map((linha) => linha.id);
}

/**
 * O status embutido por `organizations:organization_id!inner(status)` — o
 * PostgREST devolve objeto ou array conforme a cardinalidade inferida, e quem lê …
 */
export function statusDaOrgEmbutida(
  embutida: { status?: string | null } | Array<{ status?: string | null }> | null | undefined,
): string | null | undefined {
  if (!embutida) return undefined;
  return Array.isArray(embutida) ? embutida[0]?.status : embutida.status;
}

/** Lança `OrgNaoOperanteError` se a org não opera (inclusive se não aparece). Erro de leitura lança erro comum. */
export async function assertOrgOperante(db: SupabaseClient, orgId: string): Promise<void> {
  const { data, error } = await db.from("organizations").select("status").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`assertOrgOperante: ${error.message}`);
  const status = (data as { status?: string } | null)?.status ?? null;
  if (!ehOperante(status)) throw new OrgNaoOperanteError(orgId, status);
}
