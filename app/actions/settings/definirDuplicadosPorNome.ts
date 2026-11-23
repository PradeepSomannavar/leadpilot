"use server";

/**
 * ENABLE OR DISABLE "SUGGEST DUPLICATES BY NAME" — the per-organization setting from
 * issue #4138.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDuplicadosPorNome =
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

export async function definirDuplicadosPorNome(
  enable: boolean,
): Promise<ResultadoDuplicadosPorNome> {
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
  const next = { ...settings, crm: { ...crm, duplicados_por_nome: entrada.data } };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) {
    logger.error("[duplicados-por-nome] a gravação da opção falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "crm.duplicados_por_nome_alterado",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    // Do NOT put the previous `crm` in metadata: it contains the organization's
    // other rules. Only the changed boolean matters here.
    metadata: { ligado: entrada.data },
  });

  revalidatePath("/app/settings/atendimento");
  // The layout builds `ActiveOrg`; without invalidation, the change would only
  // appear after the next full reload.
  revalidatePath("/app", "layout");

  return { ok: true, ligado: entrada.data };
}
