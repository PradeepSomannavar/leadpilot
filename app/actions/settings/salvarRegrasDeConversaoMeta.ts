"use server";

/** Saves Meta conversion rules by stage (migration 0524). */
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { createAdminClient } from "@/lib/supabase/admin";
import { eventoDaEtapaMeta, VALORES_DE_EVENTO_DA_META } from "@/lib/conversoes/regras-meta";

export type SalvarRegrasMetaResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "etapa_invalida"
        | "erro_ao_gravar";
      details?: unknown;
    };

const ruleSchema = z.object({
  stage_id: z.uuid(),
  enabled: z.boolean(),
  meta_event: z.enum(VALORES_DE_EVENTO_DA_META),
});

const entradaSchema = z
  .array(ruleSchema)
  .max(200)
  .refine((list) => new Set(list.map((r) => r.stage_id)).size === list.length, {
    message: "Repeated stage.",
  });

export type RegraDeConversaoMetaInput = z.input<typeof ruleSchema>;

export async function salvarRegrasDeConversaoMeta(
  input: RegraDeConversaoMetaInput[],
): Promise<SalvarRegrasMetaResult> {
  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const orgId = activeOrg.orgId;
  const rules = parsed.data;

  // Every enabled stage must belong to THIS organization and be open: a win is
  // a purchase (handled by another consumer), and a loss is not a conversion.
  const enabledRules = rules.filter((r) => r.enabled).map((r) => r.stage_id);
  if (enabledRules.length > 0) {
    const { data: stages, error } = await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", orgId)
      .eq("is_won", false)
      .eq("is_lost", false)
      .in("id", enabledRules);
    if (error) return { ok: false, error: "erro_ao_gravar" };
    const validStages = new Set(((stages ?? []) as Array<{ id: string }>).map((e) => e.id));
    if (enabledRules.some((id) => !validStages.has(id))) return { ok: false, error: "etapa_invalida" };
  }

  const { data: existing, error: readError } = await admin
    .from("meta_ads_conversion_rules")
    .select("stage_id, event_name")
    .eq("organization_id", orgId);
  if (readError) return { ok: false, error: "erro_ao_gravar" };
  const existingByStage = new Map(
    ((existing ?? []) as Array<{ stage_id: string; event_name: string }>).map((r) => [
      r.stage_id,
      r,
    ]),
  );

  // Do not create a row for a disabled rule that never existed: there is no name to preserve.
  const rows = rules
    .filter((r) => r.enabled || existingByStage.has(r.stage_id))
    .map((r) => ({
      organization_id: orgId,
      stage_id: r.stage_id,
      event_name: existingByStage.get(r.stage_id)?.event_name ?? eventoDaEtapaMeta(r.stage_id),
      meta_event: r.meta_event,
      enabled: r.enabled,
      updated_by: authUser.id,
    }));

  if (rows.length > 0) {
    const { error } = await admin
      .from("meta_ads_conversion_rules")
      .upsert(rows, { onConflict: "organization_id,stage_id" });
    if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };
  }

  // Rules missing from the list are disabled, never deleted (see the header).
  const submitted = new Set(rules.map((r) => r.stage_id));
  const sumidas = [...existingByStage.keys()].filter((id) => !submitted.has(id));
  if (sumidas.length > 0) {
    const { error } = await admin
      .from("meta_ads_conversion_rules")
      .update({ enabled: false, updated_by: authUser.id })
      .eq("organization_id", orgId)
      .in("stage_id", sumidas);
    if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };
  }

  const hdrs = await headers();
  await audit({
    action: "meta_ads_conversion_rules.updated",
    actorUserId: authUser.id,
    organizationId: orgId,
    resourceType: "meta_ads_conversion_rules",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: ipDoCliente(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: {
      ligadas: enabledRules.length,
      desligadas: rules.length - enabledRules.length + sumidas.length,
    },
  });

  revalidatePath("/app/settings/conversoes");
  return { ok: true };
}
