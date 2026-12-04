"use server";

/** Enables or disables the `ai_decide` step for the ENTIRE COMPANY (#2367). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { CHAVE_DAS_AUTOMACOES } from "@/lib/automation/ai-decide-da-org";
import { supportWriteError } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoInterruptorAiDecide =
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
    };

export async function definirAiDecideDaEmpresa(enable: boolean): Promise<ResultadoInterruptorAiDecide> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = z.boolean().safeParse(enable);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  // Same guard as the screen: managers and above set up the rule, and it
  // decides on their behalf — nothing here deletes conversations or changes money.
  if (ROLE_RANK[org.role] < ROLE_RANK.manager) return { ok: false, error: "forbidden_role" };
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar" };

  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const automations = (settings[CHAVE_DAS_AUTOMACOES] ?? {}) as Record<string, unknown>;
  const next = { ...settings, [CHAVE_DAS_AUTOMACOES]: { ...automations, ai_decide: entrada.data } };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) return { ok: false, error: "erro_ao_gravar" };

  await audit({
    action: "settings.automation_ai_decide_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { ligado: entrada.data },
  });

  revalidatePath("/app/settings/automacoes");
  return { ok: true };
}
