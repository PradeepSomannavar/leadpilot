"use server";

/** Sets the company's MONTHLY GOAL for a metric (issue #3025, slice 1). */
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { ROLE_RANK } from "@/lib/auth/types";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";

export type DefinirMetaMensalResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "erro_ao_gravar";
      details?: unknown;
    };

/** The only metric in this slice: number of won deals. */
const SUPPORTED_METRIC = "vendas_ganhas" as const;

const entradaSchema = z.object({
  // 'YYYY-MM': the user selects the month; the DAY is always the 1st. The
  // action ensures this (the table constraint rejects any other day).
  periodo: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid month"),
  indicador: z.literal(SUPPORTED_METRIC).default(SUPPORTED_METRIC),
  alvo: z.number().int().min(1).max(1_000_000),
});

export type DefinirMetaMensalInput = z.input<typeof entradaSchema>;

export async function definirMetaMensal(
  input: DefinirMetaMensalInput,
): Promise<DefinirMetaMensalResult> {
  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  // The minimum role is `manager`, not the `admin` in `podeAdministrarEmpresa`:
  if (!canManageCompany(authUser, activeOrg) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const supabase = await createClient();
  const orgId = activeOrg.orgId;
  const { periodo: period, indicador, alvo: target } = parsed.data;
  const firstDay = `${period}-01`;

  // This month's row for the active organization. `pipeline_id is null` is the
  // COMPANY goal; the per-pipeline scope is the next slice and is not written here.
  const { data: existing, error: readError } = await supabase
    .from("crm_metas")
    .select("id, alvo")
    .eq("organization_id", orgId)
    .eq("periodo", firstDay)
    .eq("indicador", indicador)
    .is("pipeline_id", null)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar", details: readError.message };

  const previousTarget = ((existing as { alvo?: number } | null)?.alvo ?? null) as number | null;

  if (existing) {
    const { error } = await supabase
      .from("crm_metas")
      .update({ alvo: target, updated_at: new Date().toISOString() })
      .eq("id", (existing as { id: string }).id)
      .eq("organization_id", orgId);
    if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };
  } else {
    const { error } = await supabase.from("crm_metas").insert({
      organization_id: orgId,
      periodo: firstDay,
      indicador,
      pipeline_id: null,
      alvo: target,
      created_by: authUser.id,
    });
    if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };
  }

  const hdrs = await headers();
  await audit({
    action: existing ? "crm_meta.updated" : "crm_meta.created",
    actorUserId: authUser.id,
    organizationId: orgId,
    resourceType: "crm_meta",
    // No ID on creation (PostgREST does not return the inserted row without
    // `select`); identify the target by period and metric.
    resourceId: (existing as { id?: string } | null)?.id ?? null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: clientIpFromHeaders(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: {
      periodo: firstDay,
      indicador,
      alvo: target,
      // Include the PREVIOUS target: auditors need to see the change;
      // "from 40 to 25" is different from "created 25".
      alvo_anterior: previousTarget,
    },
  });

  revalidatePath("/app/settings/metas");
  revalidatePath("/app/metrics");
  return { ok: true };
}
