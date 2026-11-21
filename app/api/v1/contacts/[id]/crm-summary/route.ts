/** GET /api/v1/contacts/[id]/crm-summary — o resumo de CRM do painel do inbox. */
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

/** Sem o embed do funil o painel não consegue montar os campos customizados. */
// `stage_id` e as `etapas` do funil alimentam o seletor de etapa do painel: mover
// o negócio (ex.:
const LEAD_COLS =
  "id, title, status, value_cents, recurring_value_cents, recurring_period, recurring_months, currency, updated_at, pipeline_id, stage_id, custom_fields, tags, crm_pipelines!inner(name, settings, is_archived, etapas:crm_stages!crm_stages_pipeline_id_fkey(id, name, position, is_won, is_lost, is_archived)), crm_stages!crm_leads_stage_id_fkey(name)";
const ORDER_COLS = "id, external_id, status, total_cents, currency, created_at";
/** Acompanha o que a timeline mostra — `reason` e `actor_kind` inclusive. */
/**
 * `performed_by_user_id` entra porque a timeline dizia "Você/time" para TODA
 * ação humana — o painel sabia que uma pessoa agiu e nunca QUAL.
 */
const ACTIVITY_COLS =
  "id, type, source_module, performed_at, payload, reason, actor_kind, performed_by_user_id";
/** Passo 4 do cap. 5 — a DEMANDA chega ao lugar onde o humano atende. */
const DEMANDA_COLS =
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
      const candidato = await admin.from("prospecting_candidates")
        .select("data, created_at")
        .eq("organization_id", contactScope.organization_id).eq("contact_id", contactId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (candidato.error) return { enrichment: null, enrichment_error: true };
      if (!candidato.data) return { enrichment: null, enrichment_error: false };
      const parsed = prospectEnrichmentSchema.safeParse(candidato.data.data);
      if (!parsed.success) return { enrichment: null, enrichment_error: true };
      // Personalização só quando há auditoria para personalizar:
      let personalizacao = null;
      if (parsed.data.site) {
        const organizacao = await admin.from("organizations")
          .select("settings")
          .eq("id", contactScope.organization_id)
          .maybeSingle();
        if (!organizacao.error) {
          personalizacao = lerPersonalizacao(
            (organizacao.data as { settings?: unknown } | null)?.settings,
          );
        }
      }
      return {
        enrichment: { ...parsed.data, collected_at: candidato.data.created_at },
        enrichment_error: false,
        personalizacao,
      };
    } catch {
      return { enrichment: null, enrichment_error: true };
    }
  })();
  const anuncios = await anunciosDoContato(supabase, contactId, contactScope);
  // O contato desta conversa pode ser um número ADICIONAL do cliente (um
  // `crm_lead_links` com `target_kind='contact'`,
  const { data: vinculosRelacionados, error: vinculosErr } = await supabase
    .from("crm_lead_links")
    .select("lead_id")
    .eq("organization_id", contactScope.organization_id)
    .eq("target_kind", ALVO_DE_CONTATO)
    .eq("link_kind", VINCULO_DE_CONTATO)
    .eq("target_id", contactId);
  const idsRelacionados = (vinculosRelacionados ?? [])
    .map((v: { lead_id?: string }) => v.lead_id)
    .filter((v): v is string => typeof v === "string" && v.length > 0);

  // Próprio ABERTO primeiro: se o contato tem negócio próprio aberto, ele vence
  // o relacionado (mesma regra de `lib/leads/active-lead.ts`).
  const { data: leadsProprios, error: leadsPropriosErr } = await supabase
    .from("crm_leads")
    .select(LEAD_COLS)
    .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
    .eq("crm_pipelines.is_archived", false)
    .order("updated_at", { ascending: false })
    .limit(3);
  // Sem `if` vazio: a falha desta leitura entra na varredura de `falha` abaixo,
  // junto das outras, para o painel ver um veredito só.

  // Próprio só FECHADO não vence: o cartão "(2º número)" duplicado que alguém
  // fechou depois de juntar esconderia o negócio vivo do cliente.
  const proprios = leadsProprios ?? [];
  let leadsResolvidos = proprios;
  let leadsRelErr: { message: string } | null = null;
  if (idsRelacionados.length > 0 && !proprios.some((l) => l.status === "open")) {
    const { data: leadsRel, error } = await supabase
      .from("crm_leads")
      .select(LEAD_COLS)
      .eq("organization_id", contactScope.organization_id)
      .eq("crm_pipelines.is_archived", false)
      .in("id", idsRelacionados)
      .order("updated_at", { ascending: false })
      .limit(3);
    leadsRelErr = error;
    const rel = leadsRel ?? [];
    leadsResolvidos = [
      ...rel.filter((l) => l.status === "open"),
      ...proprios,
      ...rel.filter((l) => l.status !== "open"),
    ].slice(0, 3);
  }

  const [orders, activities, demandas, fatos, historico] = await Promise.all([
    supabase
      .from("orders")
      .select(ORDER_COLS)
      .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
      .order("created_at", { ascending: false })
      .limit(3),
    // 12 e não 5. A janela de 5 foi dimensionada quando a timeline não recebia
    // troca de comando:
    supabase
      .from("crm_lead_activities")
      .select(ACTIVITY_COLS)
      .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
      .order("performed_at", { ascending: false })
      .limit(12),
    // Só as ABERTAS: demanda encerrada é histórico e já vive na timeline.
    supabase
      .from("demandas")
      .select(DEMANDA_COLS)
      .eq("contact_id", contactId).eq("organization_id", contactScope.organization_id)
      .is("fechada_em", null)
      .order("aberta_em", { ascending: true })
      .limit(5),
    supabase.from("lead_notes").select("id, headline, body").eq("contact_id", contactId).eq("organization_id", contactScope.organization_id).order("created_at", { ascending: false }).limit(20),
    supabase.from("demandas").select("id, desfecho, fechada_em").eq("contact_id", contactId).eq("organization_id", contactScope.organization_id).not("fechada_em", "is", null).order("fechada_em", { ascending: false }).limit(5),
  ]);

  // A falha SOBE. Engolir aqui devolveria lista vazia ao cliente e recriaria,
  // do lado do servidor, exatamente a mentira que esta rota veio desfazer. …
  const falha = [
    vinculosErr,
    leadsPropriosErr,
    leadsRelErr,
    orders.error,
    activities.error,
    demandas.error,
    fatos.error,
    historico.error,
  ].find((e) => e != null);
  if (falha) {
    return fail("internal_error", falha.message, 500, { requestId });
  }

  // QUEM agiu, e não só "uma pessoa". O lookup roda sobre os autores DISTINTOS
  // da janela (12 linhas, quase sempre 1 ou 2 pessoas), e degrada declarado …
  const linhas = (activities.data ?? []) as Array<{
    performed_by_user_id?: string | null;
    [k: string]: unknown;
  }>;
  const nomes = await nomesDosAtendentes(
    contactScope.organization_id,
    linhas.map((a) => a.performed_by_user_id ?? null),
  );

  return ok(
    {
      ...enrichment,
      leads: leadsResolvidos.map((row) => comCamposDoFunil(row as Record<string, unknown>)),
      orders: orders.data ?? [],
      activities: linhas.map((a) => ({
        ...a,
        performed_by_name: a.performed_by_user_id
          ? (nomes.get(a.performed_by_user_id) ?? null)
          : null,
      })),
      demandas: demandas.data ?? [],
      fatos: fatos.data ?? [], historico: historico.data ?? [],
      ...anuncios,
      recusa_de_ofertas: situacaoDaRecusaDeOfertas(contactScope.consent),
    },
    { requestId },
  );
}

/** De qual anúncio a pessoa veio, para o painel ao lado da conversa. */
async function anunciosDoContato(
  supabase: Awaited<ReturnType<typeof createClient>>,
  contactId: string,
  contato: { organization_id: string; is_anonymized: boolean | null; source_metadata: unknown },
) {
  if (contato.is_anonymized) return { anuncio_de_origem: null, anuncio_mais_recente: null };
  const origem = lerAnuncioDoContato(contato.source_metadata);
  const { data, error } = await supabase
    .from("messages")
    .select("anuncio:metadata->anuncio, created_at")
    .eq("contact_id", contactId)
    .eq("organization_id", contato.organization_id)
    .eq("direction", "inbound")
    .not("metadata->anuncio", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const linha = error ? null : (data as { anuncio: unknown; created_at: string } | null);
  const recente = linha ? lerAnuncioDaMensagem(linha.anuncio) : null;
  const outro = recente && !(origem && mesmoAnuncio(origem, recente));
  return {
    anuncio_de_origem: origem,
    anuncio_mais_recente: outro ? { ...recente, recebido_em: linha!.created_at } : null,
  };
}

function comCamposDoFunil(row: Record<string, unknown>) {
  const { crm_pipelines, crm_stages, ...lead } = row;
  return {
    ...lead,
    field_defs: camposPorEscopo(camposDoFunil(settingsDoEmbed(crm_pipelines)), "negocio"),
    funil_nome: nomeDoEmbed(crm_pipelines),
    etapa_nome: nomeDoEmbed(crm_stages),
    etapas_do_funil: etapasDoEmbed(crm_pipelines),
    // O painel da conversa não tem o quadro em cache; sem isto a janela de perda cairia no padrão do produto.
    motivos_de_perda: motivosDoFunil(settingsDoEmbed(crm_pipelines)),
    // OS ATALHOS DO CARD (#3487). Vai o MODELO de link como está no `settings`,
    // não o link montado:
    atalhos: atalhosDoFunil(settingsDoEmbed(crm_pipelines)),
  };
}

/** As etapas ATIVAS do funil do negócio, na ordem do quadro. */
function etapasDoEmbed(embed: unknown): Array<{ id: string; name: string; is_won: boolean; is_lost: boolean }> {
  const alvo = Array.isArray(embed) ? embed[0] : embed;
  const etapas = (alvo as { etapas?: unknown } | null)?.etapas;
  if (!Array.isArray(etapas)) return [];
  return (etapas as Array<{ id: string; name: string; position: number | string; is_won: boolean; is_lost: boolean; is_archived: boolean }>)
    .filter((e) => !e.is_archived)
    .sort((a, b) => Number(a.position) - Number(b.position))
    .map((e) => ({ id: e.id, name: e.name, is_won: e.is_won, is_lost: e.is_lost }));
}

function nomeDoEmbed(embed: unknown): string | null {
  const alvo = Array.isArray(embed) ? embed[0] : embed;
  const nome = (alvo as { name?: unknown } | null)?.name;
  return typeof nome === "string" ? nome : null;
}
