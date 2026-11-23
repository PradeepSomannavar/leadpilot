"use server";

/**
 * TOGGLE "AUTOFILL AN EMPTY CONTACT RECORD WITH THE CUSTOMER'S PHONE NUMBER"
 * — the per-organization setting from issue #2593.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoTelefoneDeFichaVazia =
  | { ok: true; ligado: boolean }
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

export async function definirTelefoneDeFichaVazia(
  enable: boolean,
): Promise<ResultadoTelefoneDeFichaVazia> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = z.boolean().safeParse(enable);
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
  const next = { ...settings, crm: { ...crm, telefone_de_ficha_vazia: entrada.data } };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) {
    logger.error("[telefone-de-ficha-vazia] a gravação da opção falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "crm.telefone_de_ficha_vazia_alterado",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    // Do NOT include the previous `crm` in metadata: it contains the organization's
    // other CRM keys, and auditors read the trail, not people using the …
    metadata: { ligado: entrada.data },
  });

  revalidatePath("/app/settings/atendimento");
  // The layout builds `ActiveOrg`; without invalidation, the change would appear
  // only on the next full reload — for the same reason as the other two actions.
  revalidatePath("/app", "layout");

  return { ok: true, ligado: entrada.data };
}
