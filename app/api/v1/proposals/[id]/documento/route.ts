// app/api/v1/proposals/[id]/documento/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { translate } from "@/lib/i18n/dicionario";
import { resolverAvisoDeRevisaoSeProntaOuEncerrada } from "@/lib/propostas/aviso-de-revisao";
import { definirCaminho } from "@/lib/propostas/briefing-caminho";
import { lerSecoesEditadas, montarDocumentoDaProposta } from "@/lib/propostas/documento/documento-da-proposta";
import type { ContatoParaDocumento } from "@/lib/propostas/documento/montar-dados";
import { ondePreencher } from "@/lib/propostas/documento/rotulos-das-variaveis";
import { extrairVariaveis } from "@/lib/propostas/documento/variaveis";
import { montarEntradaDeProntidao } from "@/lib/propostas/prontidao-da-proposta";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

const sectionSchema = z.object({
  secaoId: z.string().trim().min(1).max(100),
  // null = revert to the template text. Empty text is not accepted: leaving a
  // required section blank is worse than its previous [to be determined] value.
  texto: z.string().trim().min(1).max(20000).nullable(),
});
const fieldSchema = z.object({
  campo: z
    .string()
    .max(200)
    .regex(/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)*$/)
    .refine((c) => !c.split(".").some((s) => FORBIDDEN_SEGMENTS.has(s))),
  valor: z.string().trim().min(1).max(4000),
});
const patchSchema = z.union([sectionSchema, fieldSchema]);

type Ctx = { params: Promise<{ id: string }> };
type Admin = ReturnType<typeof createAdminClient>;

interface ProposalRow {
  id: string;
  organization_id: string;
  status: string;
  /** The proposal's deal (#4533): the route uses `select("*")`, so this field is included. */
  lead_id: string | null;
  template_slug: string | null;
  template_slug_sugerido: string | null;
  briefing_json: unknown;
  secoes_editadas: unknown;
  pricing_status: "missing" | "catalog" | "manual" | "custom" | "approved";
  contact_id: string | null;
  titulo: string | null;
  prazo_dias_uteis: number | null;
  pagamento: string | null;
  valid_until: string | null;
  total_cents: number;
  moeda: string;
  created_at: string;
}

async function findProposal(admin: Admin, orgId: string, id: string): Promise<ProposalRow | null> {
  const { data } = await admin
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  return (data as ProposalRow | null) ?? null;
}

async function findContact(admin: Admin, orgId: string, contactId: string | null): Promise<ContatoParaDocumento | null> {
  if (!contactId) return null;
  const { data } = await admin
    .from("contacts")
    .select("name, display_name")
    .eq("organization_id", orgId)
    .eq("id", contactId)
    .maybeSingle();
  return (data as ContatoParaDocumento | null) ?? null;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabled = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabled) return disabled;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;
  const admin = createAdminClient();

  const proposal = await findProposal(admin, authz.org.orgId, id);
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });

  const base = {
    status: proposal.status,
    modeloSlug: proposal.template_slug,
    modeloSlugSugerido: proposal.template_slug_sugerido,
    secoes: [] as unknown[],
    variaveisFaltando: [] as string[],
    camposFaltando: [] as unknown[],
    temSecaoEditada: Object.keys(lerSecoesEditadas(proposal.secoes_editadas)).length > 0,
    prontidao: null as unknown,
    resumoComercial: null,
  };
  if (!proposal.template_slug) return ok(base, { requestId });

  const contact = await findContact(admin, authz.org.orgId, proposal.contact_id);
  const document = await montarDocumentoDaProposta(admin, authz.org.orgId, proposal, contact);
  if (!document) return ok(base, { requestId });

  const { data: items } = await admin
    .from("crm_proposal_items")
    .select("preco_unitario_cents")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id);
  const hasPricedItems = (items ?? []).length > 0 && (items ?? []).every((it) => it.preco_unitario_cents !== null);

  const prontidao = montarEntradaDeProntidao(
    {
      contact_id: proposal.contact_id,
      titulo: proposal.titulo,
      pricing_status: proposal.pricing_status,
      prazo_dias_uteis: proposal.prazo_dias_uteis,
      pagamento: proposal.pagamento,
      valid_until: proposal.valid_until,
      briefing_json: proposal.briefing_json,
    },
    hasPricedItems,
  );

  return ok(
    {
      ...base,
      modeloSlug: document.modelo.slug,
      secoes: document.secoes,
      variaveisFaltando: document.pendencias,
      camposFaltando: document.camposFaltando,
      prontidao,
    },
    { requestId },
  );
}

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
  const proposal = await findProposal(admin, authz.org.orgId, id);
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });
  // M6 plan finding without an owner: editing an already-sent proposal changed
  // the UI without changing what the customer received.
  if (proposal.status !== "rascunho") {
    return fail("proposal_context_stale", t("You can only edit the document of a proposal that's in draft."), 409, {
      requestId,
    });
  }

  if ("campo" in parsed.data) {
    const { campo: field, valor: value } = parsed.data;
    const contact = await findContact(admin, authz.org.orgId, proposal.contact_id);
    const document = await montarDocumentoDaProposta(admin, authz.org.orgId, proposal, contact);
    if (!document) {
      return fail("validation_failed", t("Choose the proposal template before filling in fields."), 422, { requestId });
    }
    const templateVariables = new Set(document.modelo.sections.flatMap((s) => extrairVariaveis(s.body)));
    if (!templateVariables.has(field) || ondePreencher(field) !== "briefing") {
      return fail("validation_failed", t("This field isn't filled in from here."), 422, { requestId });
    }

    const briefing = definirCaminho(asObject(proposal.briefing_json), field, value);
    const { error } = await admin
      .from("crm_proposals")
      .update({ briefing_json: briefing })
      .eq("organization_id", authz.org.orgId)
      .eq("id", id);
    if (error) return fail("internal_error", t("Could not save the field."), 500, { requestId });

    void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);
    void audit({
      action: "proposal.documento_campo_preenchido",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "crm_proposals",
      resourceId: id,
      requestId,
      metadata: { campo: field },
    });
    return ok({ campo: field }, { requestId });
  }

  const { secaoId: sectionId, texto: text } = parsed.data;
  const edited = lerSecoesEditadas(proposal.secoes_editadas);
  if (text === null) delete edited[sectionId];
  else edited[sectionId] = text;
  const editedSections = Object.keys(edited).length > 0 ? edited : null;

  const { error } = await admin
    .from("crm_proposals")
    .update({ secoes_editadas: editedSections })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id);
  if (error) return fail("internal_error", t("Could not save the section."), 500, { requestId });

  void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);
  void audit({
    action: "proposal.documento_editado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
    metadata: { secaoId: sectionId, restaurada: text === null },
  });

  return ok({ secoesEditadas: editedSections }, { requestId });
}
