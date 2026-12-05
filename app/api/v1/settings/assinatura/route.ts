/**
 * GET   /api/v1/settings/assinatura — the sender's signature (#2066).
 * PATCH /api/v1/settings/assinatura — saves it (manager+).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { assinaturaEntradaSchema, configAssinatura } from "@/lib/messaging/assinatura";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function readSettings(orgId: string) {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error) return { error };
  return { settings: ((data as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<string, unknown> };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_signature" });
  if (!authz.ok) return authz.response;

  const parsedFile = await readSettings(authz.org.orgId);
  if ("error" in parsedFile) return fail("internal_error", parsedFile.error?.message ?? "", 500, { requestId });
  const c = configAssinatura(parsedFile.settings);
  return ok({ humanos: c.humanos, ia: c.ia, nome_ia: c.nomeIa, por_agente: c.porAgente }, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_signature" });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);

  const parsed = assinaturaEntradaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const parsedFile = await readSettings(authz.org.orgId);
  if ("error" in parsedFile) return fail("internal_error", parsedFile.error?.message ?? "", 500, { requestId });
  // Missing `por_agente` (client older than #3310) preserves the stored value.
  const newRecord = { ...parsed.data, por_agente: parsed.data.por_agente ?? configAssinatura(parsedFile.settings).porAgente };

  // Admin client: RLS on `organizations` allows only platform admins to write.
  const { error } = await createAdminClient()
    .from("organizations")
    .update({ settings: { ...parsedFile.settings, assinatura_mensagens: newRecord } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "settings.message_signature_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: newRecord,
  });

  return ok(newRecord, { requestId });
}
