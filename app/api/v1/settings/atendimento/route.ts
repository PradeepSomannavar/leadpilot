import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  JANELA_DA_NOTA_HORAS,
  JANELA_MAXIMA_HORAS,
  lerOpcaoDaSatisfacao,
  TEXTO_DA_PERGUNTA_PADRAO,
} from "@/lib/atendimento/satisfacao";

/**
 * GET/PATCH /api/v1/settings/atendimento — o interruptor da pesquisa de
 * satisfação (#4023).
 */

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  ligado: z.boolean(),
  janela_horas: z.number().int().min(1).max(JANELA_MAXIMA_HORAS).optional(),
  pergunta: z.string().trim().min(10).max(300).optional(),
});

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "settings" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const satisfaction = lerOpcaoDaSatisfacao((data as { settings?: unknown } | null)?.settings);
  return ok({ satisfacao: satisfaction }, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "settings", allowPlatformAdmin: true });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => traduzir(sourceText, authz.user.idioma);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("validation_failed", t("Invalid body."), 422, { requestId });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid configuration."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const admin = createAdminClient();
  const { data: orgRow, error: fetchError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (fetchError) return fail("internal_error", fetchError.message, 500, { requestId });

  // Non-destructive merge at two levels: preserves other `settings` keys
  // and other keys in the block (the question and window survive toggling).
  const existingItems = ((orgRow as { settings?: unknown } | null)?.settings ?? {}) as Record<string, unknown>;
  const block = parsed.data;
  const currentBlock = (existingItems.satisfacao as Record<string, unknown> | null) ?? {};
  const nextBlock = {
    ...currentBlock,
    ligado: block.ligado,
    janela_horas: block.janela_horas ?? currentBlock.janela_horas ?? JANELA_DA_NOTA_HORAS,
    pergunta: block.pergunta ?? currentBlock.pergunta ?? TEXTO_DA_PERGUNTA_PADRAO,
  };

  const { error: writeError } = await admin
    .from("organizations")
    .update({ settings: { ...existingItems, satisfacao: nextBlock } })
    .eq("id", authz.org.orgId);
  if (writeError) return fail("internal_error", writeError.message, 500, { requestId });

  await audit({
    action: "settings.satisfacao_alterada",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { ligado: block.ligado },
  });

  return ok({ satisfacao: lerOpcaoDaSatisfacao({ satisfacao: nextBlock }) }, { requestId });
}
