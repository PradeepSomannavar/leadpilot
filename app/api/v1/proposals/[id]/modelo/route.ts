// app/api/v1/proposals/[id]/modelo/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { translate } from "@/lib/i18n/dicionario";
import { resolverModelo } from "@/lib/propostas/modelos/resolver";
import { lerSecoesEditadas } from "@/lib/propostas/documento/documento-da-proposta";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { resolverAvisoDeRevisaoSeProntaOuEncerrada } from "@/lib/propostas/aviso-de-revisao";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  template_slug: z.string().min(1).max(100).nullable(),
  descartar_reescritas: z.boolean().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabled = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabled) return disabled;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });

  const admin = createAdminClient();
  const { data: proposal } = await admin
    .from("crm_proposals")
    .select("id, status, template_slug, secoes_editadas")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });
  if ((proposal as { status: string }).status !== "rascunho") {
    return fail("proposal_context_stale", t("You can only change the template of a draft proposal."), 409, { requestId });
  }

  if (parsed.data.template_slug === null) {
    const { error } = await admin
      .from("crm_proposals")
      .update({ template_slug: null, template_version: null })
      .eq("organization_id", authz.org.orgId)
      .eq("id", id);
    if (error) return fail("internal_error", t("Failed to remove the template."), 500, { requestId });
    return ok({ template_slug: null }, { requestId });
  }

  const template = await resolverModelo(admin, authz.org.orgId, parsed.data.template_slug);
  if (!template) return fail("validation_failed", t("Template not found."), 422, { requestId });

  // §6.1 of the 21/09 spec: changing the template on an active draft loses
  // manually edited text, so require explicit confirmation.
  const current = proposal as { template_slug: string | null; secoes_editadas: unknown };
  const templateChange = current.template_slug !== null && current.template_slug !== template.slug;
  const hasRewritten = Object.keys(lerSecoesEditadas(current.secoes_editadas)).length > 0;
  if (templateChange && hasRewritten && parsed.data.descartar_reescritas !== true) {
    return fail(
      "proposal_context_stale",
      t("This proposal has sections rewritten by hand. Confirm discarding them to change the template."),
      409,
      { requestId },
    );
  }

  const { error } = await admin
    .from("crm_proposals")
    .update({
      template_slug: template.slug,
      template_version: template.version,
      template_slug_sugerido: null,
      ...(templateChange ? { secoes_editadas: null } : {}),
    })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id);
  if (error) return fail("internal_error", t("Failed to confirm the template."), 500, { requestId });

  void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);

  void audit({
    action: "proposal.modelo_confirmado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
    metadata: { template_slug: template.slug, template_version: template.version, descartou_reescritas: templateChange && hasRewritten },
  });

  return ok({ template_slug: template.slug, template_version: template.version }, { requestId });
}
