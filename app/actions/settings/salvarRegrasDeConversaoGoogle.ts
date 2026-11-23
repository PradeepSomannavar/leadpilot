"use server";

/** Saves Google Ads conversion rules by stage (migration 0436). */
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { createAdminClient } from "@/lib/supabase/admin";
import { eventoDaEtapa, VALORES_DE_CATEGORIA } from "@/lib/conversoes/regras-google";

export type SalvarRegrasResult =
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

const ruleSchema = z
  .object({
    stage_id: z.uuid(),
    enabled: z.boolean(),
    label: z.string().trim().max(100),
    google_action_id: z.string().trim().max(32).regex(/^\d*$/, "digits only"),
    category: z.enum(VALORES_DE_CATEGORIA),
    included_in_conversions: z.boolean(),
    channel: z.enum(["todos", "whatsapp", "outros"]),
  })
  .refine((r) => !r.enabled || (r.label.length > 0 && r.google_action_id.length > 0), {
    message: "An active rule needs a name and a conversion action.",
  });

const entradaSchema = z
  .array(ruleSchema)
  .max(200)
  .refine((list) => new Set(list.map((r) => r.stage_id)).size === list.length, {
    message: "Repeated stage.",
  });

export type RegraDeConversaoInput = z.input<typeof ruleSchema>;

export async function salvarRegrasDeConversaoGoogle(
  input: RegraDeConversaoInput[],
): Promise<SalvarRegrasResult> {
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
    .from("google_ads_conversion_rules")
    .select("stage_id, event_name, label, google_action_id")
    .eq("organization_id", orgId);
  if (readError) return { ok: false, error: "erro_ao_gravar" };
  type ExistingRule = {
    stage_id: string;
    event_name: string;
    label: string;
    google_action_id: string;
  };
  const existingByStage = new Map(
    ((existing ?? []) as ExistingRule[]).map((r) => [r.stage_id, r]),
  );

  // Do not create a row for a disabled rule that never existed: there is no name to preserve.
  const rows = rules
    .filter((r) => r.enabled || existingByStage.has(r.stage_id))
    .map((r) => {
      // Disabling with empty fields preserves saved values: the columns are
      // NOT NULL, and every upsert row uses the same columns.
      const before = existingByStage.get(r.stage_id);
      return {
        organization_id: orgId,
        stage_id: r.stage_id,
        event_name: before?.event_name ?? eventoDaEtapa(r.stage_id),
        label: r.label || before?.label || "Pipeline stage",
        google_action_id: r.google_action_id || before?.google_action_id || "0",
        category: r.category,
        included_in_conversions: r.included_in_conversions,
        channel: r.channel,
        enabled: r.enabled,
        updated_by: authUser.id,
      };
    });

  if (rows.length > 0) {
    const { error } = await admin
      .from("google_ads_conversion_rules")
      .upsert(rows, { onConflict: "organization_id,stage_id" });
    if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };
  }

  // Rules missing from the list are disabled, never deleted (see the header).
  const submitted = new Set(rules.map((r) => r.stage_id));
  const sumidas = [...existingByStage.keys()].filter((id) => !submitted.has(id));
  if (sumidas.length > 0) {
    const { error } = await admin
      .from("google_ads_conversion_rules")
      .update({ enabled: false, updated_by: authUser.id })
      .eq("organization_id", orgId)
      .in("stage_id", sumidas);
    if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };
  }

  const hdrs = await headers();
  await audit({
    action: "google_ads_conversion_rules.updated",
    actorUserId: authUser.id,
    organizationId: orgId,
    resourceType: "google_ads_conversion_rules",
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
