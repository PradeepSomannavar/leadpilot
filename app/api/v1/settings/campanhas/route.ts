/**
 * GET   /api/v1/settings/campanhas — the organization's campaign defaults.
 * PATCH /api/v1/settings/campanhas — saves them (manager+).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  CONFIGURACAO_PADRAO,
  configuracaoDeCampanhasSchema,
  lerConfiguracao,
} from "@/lib/campanhas/configuracao";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaign_settings" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(
    { configuracao: lerConfiguracao((data as { settings?: unknown } | null)?.settings), padrao: CONFIGURACAO_PADRAO },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaign_settings" });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => traduzir(sourceText, authz.user.idioma);

  const parsed = configuracaoDeCampanhasSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const newRecord = parsed.data;
  if (
    newRecord.janela_inicio_hora !== null &&
    newRecord.janela_fim_hora !== null &&
    newRecord.janela_fim_hora <= newRecord.janela_inicio_hora
  ) {
    return fail("validation_failed", t("The window must end after it starts."), 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const { data: existingValue, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (readError) return fail("internal_error", readError.message, 500, { requestId });

  const settings = ((existingValue as { settings?: Record<string, unknown> } | null)?.settings ??
    {}) as Record<string, unknown>;
  const { error } = await admin
    .from("organizations")
    .update({ settings: { ...settings, campanhas: newRecord } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "campaign.settings_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: newRecord as unknown as Record<string, unknown>,
  });

  return ok({ configuracao: newRecord }, { requestId });
}
