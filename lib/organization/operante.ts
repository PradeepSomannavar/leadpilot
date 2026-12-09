/**
 * "ORG OPERANTE" — a régua ÚNICA de "esta empresa pode operar?"
 * (docs/superpowers/specs/2026-09-29-cobranca-do-revendedor-design.md §4).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";

export const OPERATING_STATUS = "active" as const;

/** Por que a organização está suspensa. Par de `organizations_suspended_kind_check` (0501). */
export const SUSPENSION_TYPES = ["administrativa", "cobranca"] as const;
export type SuspensionType = (typeof SUSPENSION_TYPES)[number];

export function isOperating(status: string | null | undefined): boolean {
  return status === OPERATING_STATUS;
}

/**
 * A organização está SUSPENSA (e não só "parada"): `redacted`/`archived` também não
 * operam, mas não são suspensões.
 */
export function isSuspended(status: string | null | undefined): boolean {
  return status === "suspended";
}

/**
 * Por que a organização está suspensa, ou `null` quando ela não está suspensa
 * (inclusive redigida ou arquivada com o tipo residual).
 */
export function suspensionType(
  status: string | null | undefined,
  kind: string | null | undefined,
): SuspensionType | null {
  if (!isSuspended(status)) return null;
  return kind === "cobranca" ? "cobranca" : "administrativa";
}

/**
 * A organização não opera. `ApiError` 403 `org_suspended`: a rota /messages o
 * traduz em resposta (app/api/v1/messages/route.ts) e o agent-worker cancela sem …
 */
export class InactiveOrgError extends ApiError {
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
export async function inactiveOrgIds(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin.from("organizations").select("id").neq("status", OPERATING_STATUS);
  if (error) throw new Error(`idsDeOrgsParadas: ${error.message}`);
  return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
}

/**
 * O status embutido por `organizations:organization_id!inner(status)` — o
 * PostgREST devolve objeto ou array conforme a cardinalidade inferida, e quem lê …
 */
export function embeddedOrgStatus(
  embedded: { status?: string | null } | Array<{ status?: string | null }> | null | undefined,
): string | null | undefined {
  if (!embedded) return undefined;
  return Array.isArray(embedded) ? embedded[0]?.status : embedded.status;
}

/** Lança `OrgNaoOperanteError` se a org não opera (inclusive se não aparece). Erro de leitura lança erro comum. */
export async function assertOrgIsOperating(db: SupabaseClient, orgId: string): Promise<void> {
  const { data, error } = await db.from("organizations").select("status").eq("id", orgId).maybeSingle();
  if (error) throw new Error(`assertOrgOperante: ${error.message}`);
  const status = (data as { status?: string } | null)?.status ?? null;
  if (!isOperating(status)) throw new InactiveOrgError(orgId, status);
}
