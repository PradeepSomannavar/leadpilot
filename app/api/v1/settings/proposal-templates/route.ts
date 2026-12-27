// app/api/v1/settings/proposal-templates/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { translate } from "@/lib/i18n/dicionario";
import { BASE_TEMPLATES } from "@/lib/proposals/templates/catalog-base";
import { listOrganizationTemplates } from "@/lib/proposals/templates/organization-catalog";
import { nextVersion, sectionSchema, sectionsToSave } from "@/lib/proposals/templates/recording";
import { TEMPLATE_LABEL } from "@/lib/proposals/templates/labels";
import { companySlug, validateTemplate } from "@/lib/proposals/templates/validate-template";
import { ifProposalsDisabled } from "@/lib/proposals/entry-point";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const postSchema = z.union([
  z.object({ acao: z.literal("personalizar"), base_slug: z.string().min(1).max(100) }),
  z.object({
    acao: z.literal("novo"),
    nome: z.string().max(200),
    descricao: z.string().max(300).nullable().optional(),
    sections: z.array(sectionSchema).max(40).optional(),
    section_order: z.array(z.string().max(60)).max(40).optional(),
  }),
  z.object({ acao: z.union([z.literal("ocultar"), z.literal("mostrar")]), slug: z.string().min(1).max(100) }),
]);

const INITIAL_SECTION = {
  id: "summary",
  title: "Proposal summary",
  titleEs: null,
  body: "This proposal presents {{project.name}} to {{client.company_or_name}}.",
  bodyEs: null,
  required: true,
  conditional: false,
};

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "proposal_templates" });
  if (!authz.ok) return authz.response;
  const disabledSetting = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledSetting) return disabledSetting;
  const admin = createAdminClient();
  return ok(await listOrganizationTemplates(admin, authz.org.orgId), { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "proposal_templates" });
  if (!authz.ok) return authz.response;
  const disabledSetting = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledSetting) return disabledSetting;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);

  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });
  const admin = createAdminClient();
  const orgId = authz.org.orgId;

  // Disabling a platform template removes it from the picker and the AI list, but
  // it still resolves for proposals that already use it.
  if (parsed.data.acao === "ocultar" || parsed.data.acao === "mostrar") {
    const slug = parsed.data.slug;
    if (!Object.hasOwn(TEMPLATE_LABEL, slug)) {
      return fail("validation_failed", t("Unknown template."), 422, { requestId });
    }
    const { data: existingValue } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
    const rawValue = (existingValue as { settings?: unknown } | null)?.settings;
    const existingSettings = rawValue && typeof rawValue === "object" && !Array.isArray(rawValue) ? (rawValue as Record<string, unknown>) : {};
    const rawProposals = existingSettings.proposals;
    const currentProposals =
      rawProposals && typeof rawProposals === "object" && !Array.isArray(rawProposals)
        ? (rawProposals as Record<string, unknown>)
        : {};
    const rawHidden = currentProposals.modelos_ocultos;
    const currentHidden = Array.isArray(rawHidden) ? rawHidden.filter((s): s is string => typeof s === "string") : [];
    const list =
      parsed.data.acao === "ocultar"
        ? [...new Set([...currentHidden, slug])]
        : currentHidden.filter((s) => s !== slug);
    const mergedSettings = { ...existingSettings, proposals: { ...currentProposals, modelos_ocultos: list } };

    const { error } = await admin.from("organizations").update({ settings: mergedSettings }).eq("id", orgId);
    if (error) return fail("internal_error", t("Could not save."), 500, { requestId });

    void audit({
      action: parsed.data.acao === "ocultar" ? "proposal_template.hidden" : "proposal_template.shown",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "proposal_templates",
      resourceId: null,
      requestId,
      metadata: { slug },
    });
    return ok({ slug, oculto: parsed.data.acao === "ocultar" }, { requestId });
  }

  let row: Record<string, unknown>;
  if (parsed.data.acao === "personalizar") {
    const slug = parsed.data.base_slug;
    if (!Object.hasOwn(BASE_TEMPLATES, slug)) return fail("not_found", t("Platform template not found."), 404, { requestId });
    const { data: isActive } = await admin
      .from("proposal_templates")
      .select("id")
      .eq("organization_id", orgId)
      .eq("slug", slug)
      .eq("is_active", true)
      .maybeSingle();
    if (isActive) return fail("state_conflict", t("This template has already been customized."), 409, { requestId });
    const base = BASE_TEMPLATES[slug]!;
    row = {
      organization_id: orgId,
      slug,
      version: await nextVersion(admin, orgId, slug),
      base_slug: slug,
      base_version: base.version,
      name: TEMPLATE_LABEL[slug] ?? null,
      description: null,
      sections: sectionsToSave(base.sections),
      section_order: base.sectionOrder,
      is_active: true,
    };
  } else if (parsed.data.acao === "novo") {
    const displayName = parsed.data.nome.trim();
    const sections = parsed.data.sections ?? [INITIAL_SECTION];
    const sectionOrder = parsed.data.section_order ?? sections.map((s) => s.id);
    const validationErrors = validateTemplate({
      nome: displayName,
      descricao: parsed.data.descricao ?? null,
      sections: sections.map((s) => ({ ...s, titleEs: null, bodyEs: null })),
      sectionOrder,
    });
    if (validationErrors.length > 0) {
      return fail("validation_failed", t("The template has problems."), 422, { requestId, details: { erros: validationErrors } });
    }
    let slug = companySlug(displayName);
    for (let n = 2; n <= 9; n++) {
      const { data: exists } = await admin
        .from("proposal_templates")
        .select("id")
        .eq("organization_id", orgId)
        .eq("slug", slug)
        .eq("is_active", true)
        .maybeSingle();
      if (!exists) break;
      slug = `${companySlug(displayName).slice(0, 57)}_${n}`;
    }
    row = {
      organization_id: orgId,
      slug,
      version: await nextVersion(admin, orgId, slug),
      base_slug: null,
      base_version: null,
      name: displayName,
      description: parsed.data.descricao ?? null,
      sections: sectionsToSave(sections),
      section_order: sectionOrder,
      is_active: true,
    };
  } else {
    // Unreachable under the schema: hide/show already returned above. The else
    // lets TypeScript narrow the union in the "novo" branch.
    return fail("validation_failed", t("Invalid fields."), 422, { requestId });
  }

  const { error } = await admin.from("proposal_templates").insert({ ...row, organization_id: orgId });
  if (error) {
    if ((error as { code?: string }).code === "23505") return fail("state_conflict", t("An active template with this name already exists."), 409, { requestId });
    return fail("internal_error", t("Could not save the template."), 500, { requestId });
  }

  void audit({
    action: "proposal_template.saved",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "proposal_templates",
    resourceId: null,
    requestId,
    metadata: { slug: row.slug, acao: parsed.data.acao, version: row.version },
  });
  return ok({ slug: row.slug }, { requestId });
}
