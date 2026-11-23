"use server";

/**
 * TOGGLE "PREVIOUS BUYERS RETURN THROUGH THE CUSTOMER PIPELINE" — the per-organization
 * setting from issue #3644, along with its post-sale window.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { crmSettingsSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

/** The two fields are independent: disabling the rule does not erase the window. */
const entradaSchema = z.object({
  ligado: z.boolean(),
  posVendaDias: z.number().int().min(0).max(365),
});

export type EntradaClientePelaVenda = z.infer<typeof entradaSchema>;

export type ResultadoClientePelaVenda =
  | { ok: true; ligado: boolean; posVendaDias: number }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_role"
        | "forbidden_tenant"
        | "mfa_required"
        | "erro_ao_gravar";
    };

export async function definirClientePelaVenda(
  input: EntradaClientePelaVenda,
): Promise<ResultadoClientePelaVenda> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = entradaSchema.safeParse(input);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(user, org)) return { ok: false, error: "forbidden_role" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar" };

  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const crm = (settings.crm ?? {}) as Record<string, unknown>;
  const next = {
    ...settings,
    crm: {
      ...crm,
      cliente_pela_venda: entrada.data.ligado,
      pos_venda_dias: entrada.data.posVendaDias,
    },
  };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) {
    logger.error("[cliente-pela-venda] a gravação da opção falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "crm.cliente_pela_venda_alterado",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    // Do NOT include all of `crm` in metadata: it contains the organization's other
    // keys, and the audit trail is read by auditors, not by the screen operator.
    metadata: { ligado: entrada.data.ligado, pos_venda_dias: entrada.data.posVendaDias },
  });

  // Snapshot of what was saved, read using the SAME rule the server applies:
  const saved = crmSettingsSchema.parse(next.crm);

  revalidatePath("/app/settings/atendimento");
  // The layout builds `ActiveOrg`; without invalidation, the menu and board badge
  // would only change after the next full reload.
  revalidatePath("/app", "layout");

  return {
    ok: true,
    ligado: saved.cliente_pela_venda === true,
    posVendaDias: saved.pos_venda_dias,
  };
}
