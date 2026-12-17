/**
 * GET  /api/v1/campaign-templates — the organization's saved copy.
 * POST /api/v1/campaign-templates — saves one.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createTemplateSchema } from "@/lib/campaigns/schemas";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const COLUMNS = "id, name, body, created_at, updated_at, created_by";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaign_templates" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaign_templates")
    .select(COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .order("name", { ascending: true })
    .limit(200);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaign_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = createTemplateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("campaign_templates")
    .insert({
      organization_id: authz.org.orgId,
      name: parsed.data.name,
      body: parsed.data.body,
      created_by: authz.user.id,
      updated_by: authz.user.id,
    })
    .select(COLUMNS)
    .single();
  if (error) {
    // 23505 is the `(organization_id, name)` uniqueness constraint: two templates with the same
    // name are a recipe for using the wrong one, because people choose by name.
    if (error.code === "23505") {
      return fail("campanha_conteudo_invalido", t("There's already a saved text with that name."), 409, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  return ok(data, { requestId, status: 201 });
}
