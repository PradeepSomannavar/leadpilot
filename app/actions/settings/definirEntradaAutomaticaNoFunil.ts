"use server";

/** ENABLE OR DISABLE AUTOMATIC PIPELINE ENTRY (#3603, slice 1). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { ENTRADA_AUTOMATICA_NO_FUNIL_CHAVE } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

const entradaSchema = z.object({ ativa: z.boolean() });

export type EntradaAutomaticaNoFunilInput = z.infer<typeof entradaSchema>;

export type ResultadoDaEntradaAutomatica =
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

export async function definirEntradaAutomaticaNoFunil(
  entrada: EntradaAutomaticaNoFunilInput,
): Promise<ResultadoDaEntradaAutomatica> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const parsed = entradaSchema.safeParse(entrada);
  if (!parsed.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  // Managers and above configure the pipeline entry rule, as they do for the
  // company's other sales preferences.
  if (ROLE_RANK[org.role] < ROLE_RANK.manager) return { ok: false, error: "forbidden_role" };
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();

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
    [ENTRADA_AUTOMATICA_NO_FUNIL_CHAVE]: { ativa: parsed.data.ativa },
  };

  const { error } = await admin
    .from("organizations")
    .update({ settings: next })
    .eq("id", org.orgId);
  if (error) {
    logger.error("[entrada-automatica] a gravação da preferência falhou", {
      organization_id: org.orgId,
      error: error.message.slice(0, 120),
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "settings.entrada_automatica_no_funil_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { ativa: parsed.data.ativa },
  });

  // Settings reads the key from the `ActiveOrg` built by the layout: without invalidation,
  // the screen would keep showing the old choice until a full reload.
  revalidatePath("/app", "layout");
  return { ok: true };
}
