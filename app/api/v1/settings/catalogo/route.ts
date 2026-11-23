/**
 * PATCH /api/v1/settings/catalogo — liga ou desliga, para esta empresa, a
 * apresentação do catálogo pela IA (`settings.catalogo.apresentacao`) e o campo …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const patchSchema = z
  .object({ apresentacao: z.boolean().optional(), capacidade: z.boolean().optional() })
  .strict()
  .refine((body) => Object.keys(body).length > 0);

const ACTION_BY_SETTING = {
  apresentacao: "catalogo.apresentacao_changed",
  capacidade: "catalogo.capacidade_changed",
} as const;

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "organizations" });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => traduzir(sourceText, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });

  // Admin client: RLS on `organizations` allows only platform admins to write; a
  // session client would match zero rows and report success (issue #144).
  const db = createAdminClient();
  const parsedFile = await db.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  // Do not treat a failed read as empty `settings`: the update would erase the other configuration.
  if (parsedFile.error || !parsedFile.data) return fail("internal_error", t("Could not save."), 500, { requestId });

  const settings = parsedFile.data.settings as Record<string, unknown> | null;
  const catalog = settings?.catalogo;
  const newValue = {
    ...(settings ?? {}),
    catalogo: { ...(catalog && typeof catalog === "object" ? catalog : {}), ...parsed.data },
  };

  // Compare-and-swap the whole document, as in `settings/agenda-apresentacao`:
  // concurrent writes never lose other company settings.
  const update = db.from("organizations").update({ settings: newValue }).eq("id", orgId);
  const savedRecord = await (settings === null
    ? update.is("settings", null)
    : update.filter("settings", "eq", JSON.stringify(settings))
  )
    .select("id")
    .maybeSingle();
  if (savedRecord.error) return fail("internal_error", t("Could not save."), 500, { requestId });
  if (!savedRecord.data) {
    return fail("conflict", t("The settings changed. Reload the page and try again."), 409, { requestId });
  }

  for (const [settingKey, value] of Object.entries(parsed.data) as [keyof typeof ACTION_BY_SETTING, boolean][]) {
    void audit({
      action: ACTION_BY_SETTING[settingKey],
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "organization",
      resourceId: orgId,
      requestId,
      metadata: { [settingKey]: value },
    });
  }

  return ok(parsed.data, { requestId });
}
