"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { TemplateSummary } from "@/lib/ai/molde-de-ia";
import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import type { AdminWriteRejection } from "@/lib/auth/recusa-de-escrita-de-admin";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { isOperating } from "@/lib/organization/operante";
import { saveAiTemplate, readAiTemplate, databaseTemplateSummary } from "@/lib/installation/molde-de-ia-servidor";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateAiTemplateResult =
  | { ok: true; resumo: TemplateSummary | null }
  | { ok: false; error: "invalid_input" | "molde_invalido" | "write_failed" }
  | AdminWriteRejection;

/**
 * Selects which company's AI settings NEW companies copy when created
 * (`platform_settings.molde_de_ia_org_id`, migration 9096), or selects none.
 */
const entradaSchema = z.object({
  molde_de_ia_org_id: z.string().uuid().nullable(),
});

export async function updateAiTemplate(input: z.infer<typeof entradaSchema>): Promise<UpdateAiTemplateResult> {
  const writeAccess = await requireAdminWriteOrReject();
  if (!writeAccess.ok) return writeAccess;
  const { user } = writeAccess.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const templateId = parsed.data.molde_de_ia_org_id;

  const admin = createAdminClient();

  let summary: TemplateSummary | null = null;
  if (templateId) {
    const { data: org, error } = await admin
      .from("organizations")
      .select("id, status")
      .eq("id", templateId)
      .maybeSingle();
    if (error) return { ok: false, error: "write_failed" };
    if (!org || !isOperating((org as { status: string | null }).status)) {
      return { ok: false, error: "molde_invalido" };
    }
    summary = await databaseTemplateSummary(admin, templateId);
  }

  const previous = await readAiTemplate(admin);

  if (!(await saveAiTemplate(admin, templateId, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.molde_de_ia_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: {
      // `undefined` means the previous value could not be read; the entry says
      // so rather than claiming "there was no template."
      de: previous === undefined ? "nao_lido" : previous,
      para: templateId,
      funcoes: summary?.funcoes ?? 0,
      padrao: summary?.padrao ?? null,
    },
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/sistema");
  return { ok: true, resumo: summary };
}
