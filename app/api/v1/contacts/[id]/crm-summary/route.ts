/** GET /api/v1/contacts/[id]/crm-summary — the CRM summary for the inbox panel. */
import { createAdminClient } from "@/lib/supabase/admin";
import { lerAnuncioDaMensagem, lerAnuncioDoContato, mesmoAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { prospectEnrichmentSchema } from "@/lib/prospecting/schema";
import { lerPersonalizacao } from "@/lib/prospecting/personalizar";
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ALVO_DE_CONTATO, VINCULO_DE_CONTATO } from "@/app/api/v1/leads/[id]/contatos-relacionados/route";
import { atalhosDoFunil } from "@/lib/leads/atalhos-do-card";
import { camposDoFunil, camposPorEscopo, settingsDoEmbed } from "@/lib/leads/campos-do-funil";
import { motivosDoFunil } from "@/lib/leads/motivos-de-perda-do-funil";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { situacaoDaRecusaDeOfertas } from "@/lib/lgpd/sem-interesse";

export const dynamic = "force-dynamic";

/** The panel needs the pipeline embed to build the custom fields. */
// `stage_id` and the pipeline's `etapas` populate the panel's stage selector for
// moving the deal (e.g.:
const LEAD_COLS =
  "id, title, status, value_cents, recurring_value_cents, recurring_period, recurring_months, currency, updated_at, pipeline_id, stage_id, custom_fields, tags, crm_pipelines!inner(name, settings, is_archived, etapas:crm_stages!crm_stages_pipeline_id_fkey(id, name, position, is_won, is_lost, is_archived)), crm_stages!crm_leads_stage_id_fkey(name)";
const ORDER_COLS = "id, external_id, status, total_cents, currency, created_at";
/** Mirrors what the timeline shows, including `reason` and `actor_kind`. */
/**
 * Include `performed_by_user_id` because the timeline showed "You/team" for EVERY
 * human action — the panel knew someone acted but never WHO.
 */
const ACTIVITY_COLS =
  "id, type, source_module, performed_at, payload, reason, actor_kind, performed_by_user_id";
/** Step 4 of chapter 5 — the REQUEST reaches the human agent's workspace. */
const REQUEST_COLS =
  "id, revision, aberta_em, origem, estado, proximo_passo, proximo_passo_em, prazo_em";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id: contactId } = await ctx.params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }

  const { data: contactScope, error: scopeError } = await supabase.from("contacts")
    .select("organization_id, is_anonymized, source_metadata, consent").eq("id", contactId).maybeSingle();
  if (scopeError) return fail("internal_error", scopeError.message, 500, { requestId });
  if (!contactScope) return fail("not_found", "Contact not found.", 404, { requestId });
  // Candidates are worker-only. Authorize the contact through RLS first, then
  // scope this read to that exact contact and organization. Never expose raw data.
  const enrichment = await (async () => {
    if (contactScope.is_anonymized) return { enrichment: null, enrichment_error: false };
    try {
      const admin = createAdminClient();
      const candidate = await admin.from("prospecting_candidates")
        .select("data, created_at")
        .eq("organization_id", contactScope.organization_id).eq("contact_id", contactId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (candidate.error) return { enrichment: null, enrichment_error: true };
      if (!candidate.data) return { enrichment: null, enrichment_error: false };
      const parsed = prospectEnrichmentSchema.safeParse(candidate.data.data);
      if (!parsed.success) return { enrichment: null, enrichment_error: true };
      // Personalize only when there is an audit to personalize:
      let personalization = null;
      if (parsed.data.site) {
        const organization = await admin.from("organizations")
          .select("settings")
          .eq("id", contactScope.organization_id)
          .maybeSingle();
        if (!organization.error) {
          personalization = lerPersonalizacao(
            (organization.data as { settings?: unknown } | null)?.settings,
          );
        }
      }
      return {
        enrichment: { ...parsed.data, collected_at: candidate.data.created_at },
        enrichment_error: false,
        personalizacao: personalization,
      };
    } catch {
      return { enrichment: null, enrichment_error: true };
    }
  })();
  const ads = await contactAds(supabase, contactId, contactScope);
  // The contact in this conversation may be an ADDITIONAL number for the customer
  // (a `crm_lead_links` row with `target_kind='contact'`,
  const { data: relatedLinks, error: linksError } = await supabase
    .from("crm_lead_links")
    .select("lead_id")
    .eq("organization_id", contactScope.organization_id)
    .eq("target_kind", ALVO_DE_CONTATO)
    .eq("link_kind", VINCULO_DE_CONTATO)
    .eq("target_id", contactId);
  const relatedIds = (relatedLinks ?? [])
    .map((v: { lead_id?: string }) => v.lead_id)
    .filter((v): v is string => typeof v === "string" && v.length > 0);

  // A directly owned OPEN deal comes first: when the contact has one, it takes
  // precedence over a related deal (same rule as `lib/leads/active-lead.ts`).
  const { data: ownLeads, error: ownLeadsError } = await supabase
    .from("crm_leads")
    .select(LEAD_COLS)
    .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
    .eq("crm_pipelines.is_archived", false)
    .order("updated_at", { ascending: false })
    .limit(3);
  // No empty `if`: this read's error is included in the `queryFailure` scan below
  // alongside the others, so the panel gets a single outcome.

  // A CLOSED deal of its own does not take precedence: a duplicate "(2nd number)"
  // card closed after merging would hide the customer's active deal.
  const own = ownLeads ?? [];
  let resolvedLeads = own;
  let relatedLeadsError: { message: string } | null = null;
  if (relatedIds.length > 0 && !own.some((l) => l.status === "open")) {
    const { data: relatedLeads, error } = await supabase
      .from("crm_leads")
      .select(LEAD_COLS)
      .eq("organization_id", contactScope.organization_id)
      .eq("crm_pipelines.is_archived", false)
      .in("id", relatedIds)
      .order("updated_at", { ascending: false })
      .limit(3);
    relatedLeadsError = error;
    const rel = relatedLeads ?? [];
    resolvedLeads = [
      ...rel.filter((l) => l.status === "open"),
      ...own,
      ...rel.filter((l) => l.status !== "open"),
    ].slice(0, 3);
  }

  const [orders, activities, requests, facts, history] = await Promise.all([
    supabase
      .from("orders")
      .select(ORDER_COLS)
      .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
      .order("created_at", { ascending: false })
      .limit(3),
    // 12, not 5. The window of 5 was set before the timeline recorded changes
    // in who was in control:
    supabase
      .from("crm_lead_activities")
      .select(ACTIVITY_COLS)
      .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
      .order("performed_at", { ascending: false })
      .limit(12),
    // Only OPEN requests: closed requests are historical and already on the timeline.
    supabase
      .from("demandas")
      .select(REQUEST_COLS)
      .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
      .is("fechada_em", null)
      .order("aberta_em", { ascending: true })
      .limit(5),
    supabase.from("lead_notes").select("id, headline, body").eq("contact_id", contactId).eq("organization_id", contactScope.organization_id).order("created_at", { ascending: false }).limit(20),
    supabase.from("demandas").select("id, desfecho, fechada_em").eq("contact_id", contactId).eq("organization_id", contactScope.organization_id).not("fechada_em", "is", null).order("fechada_em", { ascending: false }).limit(5),
  ]);

  // PROPAGATE the failure. Swallowing it would return an empty list to the client
  // and recreate on the server the very misrepresentation this route was built to fix. …
  const queryFailure = [
    linksError,
    ownLeadsError,
    relatedLeadsError,
    orders.error,
    activities.error,
    requests.error,
    facts.error,
    history.error,
  ].find((e) => e != null);
  if (queryFailure) {
    return fail("internal_error", queryFailure.message, 500, { requestId });
  }

  // Show WHO acted, not just "someone". Look up DISTINCT authors in the window
  // (12 rows, usually 1 or 2 people), with an explicit fallback …
  const activityRows = (activities.data ?? []) as Array<{
    performed_by_user_id?: string | null;
    [k: string]: unknown;
  }>;
  const names = await nomesDosAtendentes(
    contactScope.organization_id,
    activityRows.map((a) => a.performed_by_user_id ?? null),
  );

  return ok(
    {
      ...enrichment,
      leads: resolvedLeads.map((row) => withPipelineFields(row as Record<string, unknown>)),
      orders: orders.data ?? [],
      activities: activityRows.map((a) => ({
        ...a,
        performed_by_name: a.performed_by_user_id
          ? (names.get(a.performed_by_user_id) ?? null)
          : null,
      })),
      demandas: requests.data ?? [],
      fatos: facts.data ?? [], historico: history.data ?? [],
      ...ads,
      recusa_de_ofertas: situacaoDaRecusaDeOfertas(contactScope.consent),
    },
    { requestId },
  );
}

/** The ad that brought in the person, shown in the panel beside the conversation. */
async function contactAds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  contactId: string,
  contact: { organization_id: string; is_anonymized: boolean | null; source_metadata: unknown },
) {
  if (contact.is_anonymized) return { anuncio_de_origem: null, anuncio_mais_recente: null };
  const sourceAd = lerAnuncioDoContato(contact.source_metadata);
  const { data, error } = await supabase
    .from("messages")
    .select("anuncio:metadata->anuncio, created_at")
    .eq("contact_id", contactId)
    .eq("organization_id", contact.organization_id)
    .eq("direction", "inbound")
    .not("metadata->anuncio", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = error ? null : (data as { anuncio: unknown; created_at: string } | null);
  const recentAd = row ? lerAnuncioDaMensagem(row.anuncio) : null;
  const differentAd = recentAd && !(sourceAd && mesmoAnuncio(sourceAd, recentAd));
  return {
    anuncio_de_origem: sourceAd,
    anuncio_mais_recente: differentAd ? { ...recentAd, recebido_em: row!.created_at } : null,
  };
}

function withPipelineFields(row: Record<string, unknown>) {
  const { crm_pipelines, crm_stages, ...lead } = row;
  return {
    ...lead,
    field_defs: camposPorEscopo(camposDoFunil(settingsDoEmbed(crm_pipelines)), "negocio"),
    funil_nome: embedName(crm_pipelines),
    etapa_nome: embedName(crm_stages),
    etapas_do_funil: embeddedStages(crm_pipelines),
    // The conversation panel doesn't cache the board; without this, the loss dialog would use the product default.
    motivos_de_perda: motivosDoFunil(settingsDoEmbed(crm_pipelines)),
    // CARD SHORTCUTS (#3487). Return the link TEMPLATE as stored in `settings`,
    // not the assembled link:
    atalhos: atalhosDoFunil(settingsDoEmbed(crm_pipelines)),
  };
}

/** The ACTIVE stages of the deal's pipeline, in board order. */
function embeddedStages(embed: unknown): Array<{ id: string; name: string; is_won: boolean; is_lost: boolean }> {
  const item = Array.isArray(embed) ? embed[0] : embed;
  const stages = (item as { etapas?: unknown } | null)?.etapas;
  if (!Array.isArray(stages)) return [];
  return (stages as Array<{ id: string; name: string; position: number | string; is_won: boolean; is_lost: boolean; is_archived: boolean }>)
    .filter((e) => !e.is_archived)
    .sort((a, b) => Number(a.position) - Number(b.position))
    .map((e) => ({ id: e.id, name: e.name, is_won: e.is_won, is_lost: e.is_lost }));
}

function embedName(embed: unknown): string | null {
  const item = Array.isArray(embed) ? embed[0] : embed;
  const name = (item as { name?: unknown } | null)?.name;
  return typeof name === "string" ? name : null;
}
