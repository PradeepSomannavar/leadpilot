"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Same range as the `organizations` CHECK constraints (migration 0766). The
 * duplication is documented:
 */
const reminderSchema = z
  .object({
    ligado: z.boolean(),
    intervaloHoras: z.number().int().min(1).max(168),
    teto: z.number().int().min(1).max(10),
  })
  .strict();

export type LembreteDeCasoParado = z.infer<typeof reminderSchema>;
export type LembreteDeCasoParadoResult = { ok: true } | { ok: false; error: string };

/**
 * Saves the ORGANIZATION's stale case reminder cadence — `case-stale-watcher`
 * reads it to flag cases waiting on the team in the Central dashboard.
 */
export async function atualizarLembreteDeCasoParado(
  input: LembreteDeCasoParado,
): Promise<LembreteDeCasoParadoResult> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const parsed = reminderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation_failed" };

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!canManageCompany(authUser, activeOrg)) return { ok: false, error: "forbidden_role" };
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const next = {
    lembrete_caso_ligado: parsed.data.ligado,
    lembrete_caso_intervalo_horas: parsed.data.intervaloHoras,
    lembrete_caso_teto: parsed.data.teto,
  };

  const { error } = await createAdminClient()
    .from("organizations")
    .update(next)
    .eq("id", activeOrg.orgId);
  if (error) return { ok: false, error: "internal_error" };

  const hdrs = await headers();
  await audit({
    action: "ai.lembrete_de_caso_configurado",
    organizationId: activeOrg.orgId,
    actorUserId: authUser.id,
    resourceType: "organization",
    resourceId: activeOrg.orgId,
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent") ?? null,
    metadata: next,
  });

  revalidatePath("/app/ai/inbox");
  return { ok: true };
}
