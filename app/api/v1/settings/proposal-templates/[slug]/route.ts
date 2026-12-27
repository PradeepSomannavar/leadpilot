// app/api/v1/settings/proposal-templates/[slug]/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { translate } from "@/lib/i18n/dicionario";
import { BASE_TEMPLATES } from "@/lib/proposals/templates/catalog-base";
import { TEMPLATE_LABEL } from "@/lib/proposals/templates/labels";
import { validateTemplate } from "@/lib/proposals/templates/validate-template";
import { nextVersion, sectionSchema, sectionsToSave } from "@/lib/proposals/templates/recording";
import { ifProposalsDisabled } from "@/lib/proposals/entry-point";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };

const patchSchema = z.object({
  nome: z.string().max(200),
  descricao: z.string().max(300).nullable(),
  sections: z.array(sectionSchema).max(40),
  section_order: z.array(z.string().max(60)).max(40),
});

interface TemplateRow {
  id: string;
  slug: string;
  name: string | null;
  description: string | null;
  version: number;
  sections: Array<{ id: string; title: string; body: string; required: boolean; conditional: boolean }>;
  section_order: string[];
}

async function activeCopy(admin: ReturnType<typeof createAdminClient>, orgId: string, slug: string) {
  const { data } = await admin
    .from("proposal_templates")
    .select("id, slug, name, description, version, sections, section_order")
    .eq("organization_id", orgId)
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();
  return (data as TemplateRow | null) ?? null;
}

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "proposal_templates" });
  if (!authz.ok) return authz.response;
  const disabledSetting = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledSetting) return disabledSetting;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);
  const { slug } = await ctx.params;
  const admin = createAdminClient();

  const copy = await activeCopy(admin, authz.org.orgId, slug);
  if (copy) {
    return ok(
      {
        slug,
        nome: copy.name ?? TEMPLATE_LABEL[slug] ?? slug,
        descricao: copy.description,
        origem: Object.hasOwn(BASE_TEMPLATES, slug) ? "personalizado" : "empresa",
        version: copy.version,
        sections: copy.sections,
        sectionOrder: copy.section_order,
      },
      { requestId },
    );
  }
  if (Object.hasOwn(BASE_TEMPLATES, slug)) {
    const base = BASE_TEMPLATES[slug]!;
    return ok(
      { slug, nome: TEMPLATE_LABEL[slug] ?? slug, descricao: null, origem: "plataforma", version: base.version, sections: base.sections, sectionOrder: base.sectionOrder },
      { requestId },
    );
  }
  return fail("not_found", t("Template not found."), 404, { requestId });
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "proposal_templates" });
  if (!authz.ok) return authz.response;
  const disabledSetting = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledSetting) return disabledSetting;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);
  const { slug } = await ctx.params;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });
  const validationErrors = validateTemplate({
    nome: parsed.data.nome,
    descricao: parsed.data.descricao,
    sections: parsed.data.sections.map((s) => ({ ...s, titleEs: null, bodyEs: null })),
    sectionOrder: parsed.data.section_order,
  });
  if (validationErrors.length > 0) return fail("validation_failed", t("The template has problems."), 422, { requestId, details: { erros: validationErrors } });

  const admin = createAdminClient();
  const copy = await activeCopy(admin, authz.org.orgId, slug);
  if (!copy) {
    return fail("state_conflict", t("Customize the platform template before editing it."), 409, { requestId });
  }
  const version = await nextVersion(admin, authz.org.orgId, slug);
  const { error } = await admin
    .from("proposal_templates")
    .update({
      name: parsed.data.nome.trim(),
      description: parsed.data.descricao,
      sections: sectionsToSave(parsed.data.sections),
      section_order: parsed.data.section_order,
      version,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", authz.org.orgId)
    .eq("id", copy.id);
  if (error) return fail("internal_error", t("Could not save the template."), 500, { requestId });

  void audit({
    action: "proposal_template.saved",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "proposal_templates",
    resourceId: copy.id,
    requestId,
    metadata: { slug, version },
  });
  return ok({ slug, version }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "proposal_templates" });
  if (!authz.ok) return authz.response;
  const disabledSetting = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledSetting) return disabledSetting;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);
  const { slug } = await ctx.params;
  const admin = createAdminClient();

  const copy = await activeCopy(admin, authz.org.orgId, slug);
  if (!copy) return fail("not_found", t("There's no company copy for this template."), 404, { requestId });
  const { error } = await admin
    .from("proposal_templates")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("organization_id", authz.org.orgId)
    .eq("id", copy.id);
  if (error) return fail("internal_error", t("Could not deactivate the template."), 500, { requestId });

  void audit({
    action: "proposal_template.deactivated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "proposal_templates",
    resourceId: copy.id,
    requestId,
    metadata: { slug },
  });
  return ok({ slug }, { requestId });
}
