"use server";

/** ENABLE OR DISABLE THE COMPANY'S OMBUDSMAN MODULE (#3611, slice 1). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { OUVIDORIA_CHAVE } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

const activationSchema = z.strictObject({ ativa: z.boolean() });

export type OuvidoriaInput = z.infer<typeof activationSchema>;

export type ResultadoDaOuvidoria =
  | { ok: true }
  | {
      ok: false;
      error: "validation_failed" | "unauthenticated" | "forbidden_tenant" | "forbidden_role" | "mfa_required" | "modulo_nao_instalado" | "erro_ao_gravar";
    };

export async function definirOuvidoriaDaEmpresa(
  entrada: OuvidoriaInput,
): Promise<ResultadoDaOuvidoria> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const parsed = activationSchema.safeParse(entrada);
  if (!parsed.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (ROLE_RANK[org.role] < ROLE_RANK.admin) return { ok: false, error: "forbidden_role" };
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  if (parsed.data.ativa && !(await isModuleEnabled(admin, "ouvidoria"))) {
    return { ok: false, error: "modulo_nao_instalado" };
  }

  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar" };

  const settings = ((current as { settings?: unknown } | null)?.settings ?? {}) as Record<
    string,
    unknown
  >;
  const next = {
    ...settings,
    [OUVIDORIA_CHAVE]: { ativa: parsed.data.ativa },
  };

  const { error } = await admin
    .from("organizations")
    .update({ settings: next })
    .eq("id", org.orgId);
  if (error) {
    logger.error("[ouvidoria] a gravação da ativação falhou", {
      organization_id: org.orgId,
      error: error.message.slice(0, 120),
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "settings.ouvidoria_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { ativa: parsed.data.ativa },
  });

  // `/app` reads the key from the `ActiveOrg` built by the layout: without invalidation,
  // the screen would keep the old choice until a full reload.
  revalidatePath("/app", "layout");
  return { ok: true };
}
