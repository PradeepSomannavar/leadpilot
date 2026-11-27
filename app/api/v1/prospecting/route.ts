import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { createAdminClient } from "@/lib/supabase/admin";
import { capabilitiesOf } from "@/lib/channels/capabilities";
import type { ChannelProvider } from "@/lib/channels/types";
import { ProspectingError } from "@/lib/prospecting/provider";
import { campaignConfigSchema, prospectingInputSchema, type Prospect } from "@/lib/prospecting/schema";
import { arquivadaEm } from "@/lib/prospecting/arquivamento";
import { configPadraoDaOrganizacao } from "@/lib/prospecting/config-padrao";
import { provedorExigeCredencialDaOrganizacao } from "@/lib/prospecting/provedor";
import { auditarSite } from "@/lib/prospecting/site-fetch";
import { gravarPrevia } from "@/lib/prospecting/previa";
import { gerarPreviaDoCandidato } from "@/lib/prospecting/previa-gerar";
import { enriquecerSitesPendentes } from "@/lib/prospecting/site-enrich";
import { lerPersonalizacao } from "@/lib/prospecting/personalizar";
import {
  completarLinksDoContato,
  contatoPrecisaDeLinks,
  linksDoCandidato,
} from "@/lib/prospecting/links-do-candidato";
import {
  activateCampaign,
  adjustPace,
  adjustTags,
  arquivarCampanha,
  assertCanalLivre,
  configureCredential,
  createSearch,
  desarquivarCampanha,
  descartarDesmarcadas,
  editBriefing,
  selecionarNaFila,
  validateConfig,
  withProspectingLock,
  type Campaign,
} from "@/lib/prospecting/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const headers = { "Cache-Control": "no-store" };
const ACTIONS_OPEN_TO_TOKENS = new Set<string>(["configure", "search", "pause"]);
/**
 * SQL mirror of `pontuarCandidato` (the `site` offer and automation via
 * `c.config->'ofertas'->>0`). Ordering with pagination; TypeScript shows the badge and reason.
 */
const SCORE_ORDERING = `(least(greatest(coalesce((p.data->>'rating')::float, 0) - 4.0, 0), 1) * 40
  + least(coalesce((p.data->>'reviews')::int, 0), case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 150 else 100 end)
    * case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 0.4 else 0.3 end
  + case when coalesce((p.data->'site'->>'provisorio')::boolean, false) then 18
    else case coalesce(p.data->'site'->>'classe', '')
      when 'nao-medido' then 18
      when 'sem-site' then case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 20 else 30 end
      when 'agregador' then case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 20 else 30 end
      when 'site-ruim' then case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 14 else 22 end
      when 'fora-do-ar' then case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 16 else 25 end
      when 'ssl-invalido' then case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 16 else 25 end
      when 'site-ok' then case when coalesce(c.config->'ofertas'->>0, 'site') like '%automacao%' then 14 else 10 end
      else 0 end end) desc, p.created_at desc`;
function failure(error: unknown, requestId: string) {
  return fail(
    // Preserve the error CODE when present (number conflict:
    // `prospecting_channel_busy`); otherwise use the usual generic code.
    error instanceof ProspectingError
      ? (error.codigo ?? "prospecting_unavailable")
      : "prospecting_unavailable",
    error instanceof ProspectingError
      ? error.message
      : "Couldn't complete the operation. Check the settings and try again.",
    error instanceof ProspectingError ? error.status : 500,
    {
      requestId,
      headers,
      // `details` lets the UI offer "open this campaign" instead of only
      // showing a message; without it, a busy-number 409 would force the ...
      ...(error instanceof ProspectingError && error.detalhes
        ? { details: error.detalhes }
        : {}),
    },
  );
}
export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  const auth = await resolveAuthDual(req, {
    requestId,
    resource: "prospecting",
    role: "admin",
    scope: "mcp:read",
  });
  if (!auth.ok) return auth.response;
  const orderCandidates = req.nextUrl.searchParams.get("ordenar");
  if (orderCandidates !== null && orderCandidates !== "score")
    return fail("validation_failed", "Invalid sort: use 'score' or leave it out.", 422, {
      requestId,
      headers,
    });
  try {
    const db = getRequestPool();
    const org = auth.organizationId;
    const candidateOrder =
      orderCandidates === "score" ? SCORE_ORDERING : "p.created_at desc";
    const [settings, campaigns, candidates, agents, channels, stages, organization] = await Promise.all([
      db.query("select organization_id from prospecting_settings where organization_id=$1", [org]),
      db.query(
        // #4359: non-archived campaigns come first because the list is limited
        // to 50 and the UI separates the two groups.
        "select id,name,search,config,status,search_status,run_id,cost_usd,result_count,skipped_count,error,next_send_at,created_at,channel_session_id from prospecting_campaigns where organization_id=$1 order by (config->>'arquivada_em' is null) desc, created_at desc limit 50",
        [org],
      ),
      db.query(
        `select p.id,p.campaign_id,p.data,p.status,p.selected,p.error,p.lead_id,p.conversation_id,p.attempted_at,p.automatic_sends,p.exit_offered_at,m.status as message_status,ct.is_blocked,case when l.stage_id::text=c.config->>'qualified_stage_id' then 'qualified' when v.last_inbound_at is not null then 'replied' else p.status end as progress from prospecting_candidates p join prospecting_campaigns c on c.organization_id=p.organization_id and c.id=p.campaign_id left join crm_leads l on l.organization_id=p.organization_id and l.id=p.lead_id left join conversations v on v.organization_id=p.organization_id and v.id=p.conversation_id left join messages m on m.organization_id=p.organization_id and m.id=p.message_id left join contacts ct on ct.organization_id=p.organization_id and ct.id=p.contact_id where p.organization_id=$1 order by ${candidateOrder} limit 5000`,
        [org],
      ),
      db.query(
        "select id,name from ai_agents where organization_id=$1 and published_version_id is not null and archived_at is null and paused_at is null and operation_mode='automatic' order by name",
        [org],
      ),
      db.query(
        "select id,display_name,phone_number,provider,status from channel_sessions where organization_id=$1 and archived_at is null order by created_at",
        [org],
      ),
      db.query(
        "select s.id,s.name,s.pipeline_id,p.name as pipeline_name from crm_stages s join crm_pipelines p on p.id=s.pipeline_id and p.organization_id=s.organization_id where s.organization_id=$1 and not s.is_archived and not s.is_won and not s.is_lost order by p.name,s.position",
        [org],
      ),
      // Use the ORGANIZATION language, the same source used by the worker's
      // footer: the UI hint quotes the sent message, not the interface language.
      db.query<{ settings: unknown; locale: string | null }>(
        "select settings, locale from organizations where id=$1",
        [org],
      ),
    ]);
    // The UI only promises "Generating preview…" for a campaign without an
    // agent when a default agent exists (`config-padrao.ts`). Failure here does not break the list.
    const previaPadrao = await configPadraoDaOrganizacao(db, org)
      .then((p) => p !== null)
      .catch(() => false);
    // `configured` enables search in the UI. `local-http` (#2942) does not save
    // a per-organization key (the URL belongs to the installation), so no saved
    // organization credential is required.
    const configured =
      !!settings.rows.length ||
      !(await provedorExigeCredencialDaOrganizacao(db, org).catch(() => true));
    const personalization = lerPersonalizacao(
      (organization.rows[0] as { settings?: unknown } | undefined)?.settings,
    );
    return ok(
      {
        configured,
        campaigns: campaigns.rows,
        candidates: candidates.rows,
        previa_padrao: previaPadrao,
        personalizacao: personalization,
        agents: agents.rows,
        channels: channels.rows.filter((c) => {
          try {
            return capabilitiesOf(c.provider as ChannelProvider).freeformOutsideWindow;
          } catch {
            return false;
          }
        }),
        stages: stages.rows,
        organization_locale: organization.rows[0]?.locale ?? null,
      },
      { requestId, headers },
    );
  } catch (error) {
    return failure(error, requestId);
  }
}
export async function POST(req: NextRequest) {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const auth = await resolveAuthDual(req, {
    requestId,
    resource: "prospecting",
    role: "admin",
    scope: "mcp:write",
  });
  if (!auth.ok) return auth.response;
  const limitResponse = await tetoDeEscritaDoToken(auth, "prospecting", requestId);
  if (limitResponse) return limitResponse;

  const parsed = prospectingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return fail(
      "validation_failed",
      "Check the fields: audience, region, limits and campaign settings.",
      422,
      { requestId, headers },
    );
  const body = parsed.data;
  // Use an allowlist, not a denylist: starting or resuming a campaign SENDS
  // messages to people who have never contacted the company; #1875 keeps sending
  // under a person's control.
  if (auth.via === "token" && !ACTIONS_OPEN_TO_TOKENS.has(body.action))
    return fail(
      "forbidden",
      "With a token, prospecting can only configure, search and pause. Starting or resuming a campaign requires the screen: sending stays under a person's control.",
      403,
      { requestId, headers },
    );
  const org = auth.organizationId;
  try {
    const pool = getRequestPool();
    const admin = createAdminClient();
    let result: unknown;
    let auditMetadata: Record<string, unknown> = { operation: body.action };
    if (body.action === "configure") {
      await configureCredential(pool, admin, org, body.api_key);
      result = { configured: true };
    } else if (body.action === "search")
      result = await createSearch(pool, admin, org, body.request_id, body.search);
    else if (body.action === "start")
      result = await activateCampaign(pool, admin, org, body.id, body.config);
    else if (body.action === "pause") {
      // Pause does not wait for the worker lock; the delivery guard sees it before sending.
      const changed = await pool.query(
        "update prospecting_campaigns set status='paused',updated_at=now() where organization_id=$1 and id=$2 and status='running' returning id",
        [org, body.id],
      );
      if (!changed.rows.length)
        throw new ProspectingError("Running campaign not found.", 404);
      result = { paused: true };
    } else if (body.action === "adjust_pace") {
      const { previous, next } = await adjustPace(pool, org, body.id, {
        daily_limit: body.daily_limit,
        interval_minutes: body.interval_minutes,
      });
      result = next;
      // History must record the BEFORE and AFTER values; the action name alone is not enough.
      auditMetadata = { operation: body.action, previous, next };
    } else if (body.action === "adjust_tags") {
      // Same pacing rule (spec 27): only paused campaigns; audit the before and after values.
      const { previous, next } = await adjustTags(pool, org, body.id, body.contact_tags);
      result = next;
      auditMetadata = { operation: body.action, previous, next };
    } else if (body.action === "edit_briefing") {
      // Same pacing rule (#4570): only paused campaigns. Text and offers are
      // read from config each turn, so saving here affects future turns.
      const { previous, next } = await editBriefing(pool, org, body.id, {
        instruction: body.instruction,
        qualification: body.qualification,
        ofertas: body.ofertas,
      });
      result = next;
      auditMetadata = { operation: body.action, previous, next };
    } else if (body.action === "select") {
      result = await withProspectingLock(pool, org, async (db) => {
        const campaign = (
          await db.query(
            "select id from prospecting_campaigns where organization_id=$1 and id=$2 and status='draft'",
            [org, body.id],
          )
        ).rows[0];
        if (!campaign)
          throw new ProspectingError("The campaign isn't in preparation for selecting companies.", 409);
        const { rows } = await db.query<{ id: string }>(
          "update prospecting_candidates set selected=$3,updated_at=now() where organization_id=$1 and campaign_id=$2 and status='new' and id=any($4::uuid[]) returning id",
          [org, body.id, body.selected, body.candidate_ids],
        );
        return { selected: body.selected, candidates_id: rows.map((r) => r.id) };
      });
    } else if (body.action === "select_in_queue") {
      const queue = await selecionarNaFila(pool, org, body.id, body.candidate_ids, body.selected);
      result = queue;
      // Count companies that actually changed (the server ignores those that could not change).
      auditMetadata = {
        operation: body.action,
        selected: body.selected,
        changed: queue.changed_ids.length,
      };
    } else if (body.action === "discard_unselected") {
      const discard = await descartarDesmarcadas(pool, org, body.id);
      result = discard;
      // History must record HOW MANY rows were removed: deletion is this route's
      // only irreversible action, and "someone deleted" without a count cannot be audited later.
      auditMetadata = { operation: body.action, discarded: discard.discarded };
    } else if (body.action === "reanalisar_site") {
      const reanalise = await withProspectingLock(pool, org, async (db) => {
        const alvos = (
          await db.query<{ id: string; website: string | null }>(
            "select id, data->>'website' as website from prospecting_candidates where organization_id=$1 and campaign_id=$2 and id=any($3::uuid[])",
            [org, body.id, body.candidate_ids],
          )
        ).rows;
        const currentIso = new Date().toISOString();
        const classes: Record<string, number> = {};
        let reenriquecidos = 0;
        for (const target of alvos) {
          if (!target.website || target.website.trim() === "") continue;
          try {
            const verdict = await auditarSite(target.website, currentIso);
            const updated = await db.query(
              "update prospecting_candidates set data = data || jsonb_build_object('site', $4::jsonb), updated_at = now() where organization_id=$1 and campaign_id=$2 and id=$3",
              [org, body.id, target.id, JSON.stringify(verdict)],
            );
            if ((updated.rowCount ?? 0) > 0) {
              reenriquecidos++;
              classes[verdict.classe] = (classes[verdict.classe] ?? 0) + 1;
            }
          } catch {
            continue;
          }
        }
        return { reenriquecidos, classes };
      });
      result = reanalise;
      auditMetadata = {
        operation: body.action,
        reenriquecidos: reanalise.reenriquecidos,
        classes: reanalise.classes,
      };
    } else if (body.action === "prever_abordagem") {
      // Generate the copy, SAVE the candidate preview (B1), and audit it.
      // This operation is no longer read-only.
      const rows = await pool.query(
        "select pc.id, pc.data, pc.status, pc.contact_id, pc.campaign_id, c.config, c.search from prospecting_candidates pc join prospecting_campaigns c on c.organization_id=pc.organization_id and c.id=pc.campaign_id where pc.organization_id=$1 and pc.campaign_id=$2 and pc.id=$3",
        [org, body.id, body.candidate_id],
      );
      const row = rows.rows[0] as
        | {
            id: string;
            data: Prospect;
            status: string;
            contact_id: string | null;
            config: unknown;
            search: { niche?: string };
          }
        | undefined;
      if (!row) throw new ProspectingError("Candidate not found.", 404);
      // Generation lives in `gerarPreviaDoCandidato` (B2), the SAME function
      // called by automatic tick preparation.
      const campaignConfig = campaignConfigSchema.safeParse(row.config);
      const padrao =
        campaignConfig.success && campaignConfig.data.agent_id
          ? null
          : await configPadraoDaOrganizacao(pool, org);
      const generated = await gerarPreviaDoCandidato(
        pool,
        org,
        padrao ? { ...row, config: padrao.config } : row,
      );
      if (!generated.ok) {
        if (generated.motivo === "auditoria_pendente")
          // This is for candidates with a website who still need a verdict.
          // Candidates without their own site already have derived `sem-site` and never reach this branch.
          throw new ProspectingError(
            "Audit pending for this candidate. Wait for the tick or use Reanalyze site.",
            409,
          );
        // Partially saved config (without `agent_id`) is not a configured
        // campaign: return a UI-readable 422, not a ZodError (500).
        if (generated.motivo === "sem_agente")
          throw new ProspectingError("Choose the campaign's agent to preview.", 422);
        throw new ProspectingError(`The AI didn't produce an approach: ${generated.detalhe}.`, 422);
      }
      const { previa, estrategia: strategy, score } = generated;
      // Anchor the preview to the audit KEY, never an arbitrary timestamp.
      // FAIL-OPEN:
      let saved = false;
      try {
        await gravarPrevia(pool, {
          organizationId: org,
          campaignId: body.id,
          candidateId: body.candidate_id,
          previa,
        });
        saved = true;
        await audit({
          action: "prospecting.preview_saved",
          organizationId: org,
          actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
          actorApiTokenId: auth.apiTokenId ?? null,
          resourceType: "prospecting",
          resourceId: body.candidate_id,
          metadata: { operation: body.action, score: score.valor },
          requestId,
        });
      } catch (error) {
        logger.warn("prospecting.preview_not_saved", {
          requestId,
          campaignId: body.id,
          candidateId: body.candidate_id,
          message: error instanceof Error ? error.message : "erro desconhecido",
        });
      }
      result = { mensagem: generated.texto, estrategia: strategy, score, salva: saved };
    } else if (body.action === "verificar_sites") {
      // "Check now" (spec 24): runs automatic tick preparation
      // (`prepararCandidatos`) early — the SAME enrichment, with a two-minute time budget.
      const enriquecido = await withProspectingLock(pool, org, async (db) =>
        enriquecerSitesPendentes(db, org, requestId, Date.now() + 120_000, body.id),
      );
      result = enriquecido;
      auditMetadata = {
        operation: body.action,
        enriquecidos: enriquecido.enriquecidos,
        classes: enriquecido.classes,
      };
    } else if (body.action === "completar_fichas") {
      // "Complete profiles" (spec 26 §3.3): for each campaign candidate who
      // already has a contact, add missing links to the profile (preserving user-entered data).
      const MAX_WRITES = 100;
      const summary = await withProspectingLock(pool, org, async (db) => {
        const candidates = (
          await db.query<{ contact_id: string; data: Prospect }>(
            "select contact_id, data from prospecting_candidates where organization_id=$1 and campaign_id=$2 and contact_id is not null order by id",
            [org, body.id],
          )
        ).rows;
        let completed = 0;
        let jaCompletas = 0;
        let withoutLinks = 0;
        let remaining = 0;
        for (const candidate of candidates) {
          const links = linksDoCandidato(candidate.data);
          if (Object.keys(links).length === 0) {
            withoutLinks++;
            continue;
          }
          if (completed >= MAX_WRITES) {
            if (await contatoPrecisaDeLinks(db, org, candidate.contact_id, links)) remaining++;
            else jaCompletas++;
            continue;
          }
          if (await completarLinksDoContato(db, org, candidate.contact_id, links)) completed++;
          else jaCompletas++;
        }
        return { completadas: completed, ja_completas: jaCompletas, sem_links: withoutLinks, faltam: remaining };
      });
      result = summary;
      // No addresses in the audit trail: counts only (the log contains no contact data).
      auditMetadata = {
        operation: body.action,
        completadas: summary.completadas,
        ja_completas: summary.ja_completas,
        sem_links: summary.sem_links,
      };
    } else if (body.action === "arquivar" || body.action === "desarquivar") {
      // #4359 — ARCHIVING DOES NOT DELETE. The only effect is the
      // `config.arquivada_em` marker (and pausing a campaign that was `running`).
      const arquivamento =
        body.action === "arquivar"
          ? await arquivarCampanha(pool, org, body.id)
          : await desarquivarCampanha(pool, org, body.id);
      result = arquivamento;
      // Record the state AFTER the action: "archived" without saying whether
      // the campaign was paused does not show later if sending stopped.
      auditMetadata = {
        operation: body.action,
        ja_estava: arquivamento.ja_estava,
        status: arquivamento.status,
      };
    } else {
      result = await withProspectingLock(pool, org, async (db) => {
        const c = (
          await db.query<Campaign>(
            "select * from prospecting_campaigns where organization_id=$1 and id=$2 and status='paused'",
            [org, body.id],
          )
        ).rows[0];
        if (!c?.config) throw new ProspectingError("Paused campaign not found.", 404);
        // #4359: an ARCHIVED campaign cannot be resumed by the server. It was
        // removed from the list so it would no longer be visible.
        if (arquivadaEm(c.config))
          throw new ProspectingError("Unarchive the campaign before resuming.", 409);
        const config = await validateConfig(db, org, c.config);
        // Same rule as `start` (#3896): resumption also applies to the NUMBER.
        await assertCanalLivre(db, org, body.id, config.channel_session_id);
        try {
          await db.query(
            "update prospecting_campaigns set status='running',channel_session_id=$3,error=null,channel_down_since=null,next_send_at=greatest(next_send_at,now()+interval '1 minute'),updated_at=now() where organization_id=$1 and id=$2",
            [org, body.id, config.channel_session_id],
          );
        } catch (error) {
          // 23505 = `prospecting_one_running_canal`: someone claimed the number
          // between the check and the UPDATE.
          if ((error as { code?: string }).code === "23505")
            await assertCanalLivre(db, org, body.id, config.channel_session_id);
          throw error;
        }
        return { resumed: true };
      });
    }
    const resourceId = "id" in body ? body.id : null;
    // Preview is audited INSIDE the block (only after the save succeeds).
    // Return here without recording a "changed" event for a change that did not happen.
    if (body.action === "prever_abordagem") return ok(result, { requestId, headers });
    await audit({
      action: "prospecting.changed",
      organizationId: org,
      actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
      actorApiTokenId: auth.apiTokenId ?? null,
      resourceType: "prospecting",
      resourceId,
      metadata: auditMetadata,
      requestId,
    });
    return ok(result, { requestId, headers });
  } catch (error) {
    return failure(error, requestId);
  }
}
