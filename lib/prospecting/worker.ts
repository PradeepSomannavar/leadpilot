import { randomUUID } from "node:crypto";
import { audit } from "@/lib/audit";
import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { loadChannelKnobs, loadPacingState, recordSend } from "@/lib/agent-engine/pacing/store";
import {
  dayStartInTz,
  decidePacing,
  janelaDeProspeccaoAberta,
  proximaAberturaDaProspeccao,
} from "@/lib/agent-engine/pacing/engine";
import { gerarAbordagemDeFormulario } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import { comSaida } from "./rodape-de-saida";
import { splitForSend } from "@/lib/agent-engine/agent/split-message";
import type { Message } from "@/lib/types/messaging";
import {
  proximoEnvioDaEsteiraFria,
  tetoDiarioDaEsteiraFria,
} from "./ritmo-da-esteira-fria";
import { parseServiceBoundary } from "@/lib/atendimento/fronteira";
import { autorizarContatoParaIA } from "@/lib/ai/elegibilidade/autorizacao";
import { decidirPreGoLiveDoCanalViaSupabase } from "@/lib/ai/elegibilidade/consulta-pre-go-live";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  assertProspectingContinuation,
  assertProspectingDelivery,
  vetoDoContatoAntesDaVaga,
} from "./guard";
import { instrucaoDeAbordagemFria, montarDadosDeAbordagem, estrategiaDoCandidato } from "./estrategia-site";
import {
  INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN,
  LIMITE_TENTATIVAS,
  siteEfetivo,
} from "./site-efetivo";
import { previaDoAgente } from "./previa";
import { blocoVozVendedor, personalizacaoDaOrganizacao } from "./personalizar";
import { campaignConfigSchema, type OfertaDaCampanha } from "./schema";
import { prepararCandidatos } from "./preparo";
import { provedoresQueConferemNumero } from "@/lib/channels";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { CanalReconectandoError, ProspectingError } from "./provider";
import { mensagemDaRecusaDoCanal } from "./motivo-da-pausa";
import { canalDaCampanha } from "./canal-da-campanha";
import { pedidoDaProspeccao } from "./pedido-da-prospeccao";
import {
  abordagensComMidiaDesde,
  prepararMidiaDaAbordagem,
  TETO_DE_LEGENDA,
  TETO_DIARIO_DE_MIDIA_POR_NUMERO,
} from "./midia-da-abordagem";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import {
  withProspectingLock,
  synchronizeSearch,
  validateConfig,
  prepararCandidatoNoEnvio,
  MSG_CANAL_DESCONECTADO,
  type Campaign,
  type Candidate,
} from "./store";

const LIMIT_OF_BUBBLES_OF_OUTREACH = 3;

export const TETO_DO_ADIAMENTO_MS = 30 * 60_000;

export async function sendNextCandidate(
  pool: pg.Pool,
  db: pg.PoolClient,
  admin: SupabaseClient,
  c: Campaign,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
) {
  const cfg = campaignConfigSchema.parse(c.config);
  const channelLocal = canalDaCampanha(c);
  if (!channelLocal)
    throw new ProspectingError(
      "The campaign doesn't have a WhatsApp connection set. Pause it and start again choosing a connection.",
    );
  if (c.channel_session_id && c.channel_session_id !== cfg.channel_session_id)
    throw new ProspectingError(
      "The connection saved in the campaign differs from its settings. Pause it and start again choosing a connection.",
    );
  await validateConfig(db, c.organization_id, cfg);
  if (c.channel_down_since != null)
    await db.query(
      "update prospecting_campaigns set channel_down_since=null,updated_at=now() where organization_id=$1 and id=$2",
      [c.organization_id, c.id],
    );
  if (new Date(c.next_send_at).getTime() > Date.now()) return;
  const { knobs, numberActivatedAt } = await loadChannelKnobs(db, c.organization_id, channelLocal);
  const now = new Date();
  const nextWindow = janelaDeProspeccaoAberta(now, knobs)
    ? null
    : proximaAberturaDaProspeccao(now, knobs);
  if (nextWindow) {
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, nextWindow],
    );
    return;
  }
  const pacingState = await loadPacingState(db, c.organization_id, channelLocal, {
    now,
    timezone: knobs.timezone,
    numberActivatedAt,
  });
  const channel = (
    await db.query(
      "select daily_message_limit from channel_sessions where organization_id=$1 and id=$2 and archived_at is null",
      [c.organization_id, channelLocal],
    )
  ).rows[0];
  if (!channel) throw new ProspectingError("Outgoing connection unavailable.");
  const pacing = decidePacing({
    now,
    knobs,
    state: pacingState,
    crmDailyLimit: channel.daily_message_limit,
    prospeccao: true,
  });
  if (!pacing.allow || pacing.waitMs > 0) {
    const next = pacing.allow ? new Date(now.getTime() + pacing.waitMs) : pacing.nextAllowedAt;
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, next],
    );
    return;
  }
  const { rows: counts } = await db.query<{
    campaign: number;
    total: number;
    retry_at: Date | null;
    last_attempt: Date | null;
  }>(
    "select count(*) filter(where p.campaign_id=$2)::int as campaign,count(*)::int as total,max(p.attempted_at) as last_attempt,min(p.attempted_at)+interval '24 hours' as retry_at from prospecting_candidates p join prospecting_campaigns pc on pc.organization_id=p.organization_id and pc.id=p.campaign_id where p.organization_id=$1 and pc.channel_session_id=$3 and p.attempted_at>now()-interval '24 hours'",
    [c.organization_id, c.id, channelLocal],
  );
  const count = counts[0]!;
  const ageInDays = numberActivatedAt
    ? Math.floor((now.getTime() - new Date(numberActivatedAt).getTime()) / 86_400_000)
    : 0;
  const tetoFrio = tetoDiarioDaEsteiraFria(knobs, ageInDays);
  if (tetoFrio !== null && count.total >= tetoFrio) {
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, count.retry_at],
    );
    return;
  }
  if (count.campaign >= cfg.daily_limit || count.total >= 50) {
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, count.retry_at],
    );
    return;
  }
  if (count.last_attempt) {
    const next = new Date(new Date(count.last_attempt).getTime() + cfg.interval_minutes * 60000);
    if (next > now) {
      await db.query(
        "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
        [c.organization_id, c.id, next],
      );
      return;
    }
  }
  const queued = (
    await db.query<Candidate>(
      "select * from prospecting_candidates where organization_id=$1 and campaign_id=$2 and status='queued' order by created_at,id limit 1",
      [c.organization_id, c.id],
    )
  ).rows[0];
  if (!queued) {
    await db.query(
      "update prospecting_campaigns set status='completed',updated_at=now() where organization_id=$1 and id=$2 and status='running'",
      [c.organization_id, c.id],
    );
    return;
  }
  const preflight = await decidirPreGoLiveDoCanalViaSupabase(admin, {
    organizationId: c.organization_id,
    channelSessionId: channelLocal,
    contactPhoneNumber: queued.phone ?? "",
  });
  if (!preflight.permite)
    throw new ProspectingError(mensagemDaRecusaDoCanal(preflight.motivo));
  const p =
    cfg.funnel_entry === "on_send" && !queued.conversation_id
      ? await prepararCandidatoNoEnvio(db, admin, c, cfg, queued)
      : queued;
  if (!p) return;
  const locale =
    (
      await db.query<{ locale: string | null }>(
        "select locale from organizations where id=$1",
        [c.organization_id],
      )
    ).rows[0]?.locale ?? null;
  const boundary = parseServiceBoundary(p.service_boundary);
  if (!boundary || !p.contact_id || !p.conversation_id)
    throw new ProspectingError(
      "Outreach destination incomplete for this candidate.",
      422,
      "candidato",
    );
  const vetoBefore = await vetoDoContatoAntesDaVaga(admin, c.organization_id, p.contact_id);
  if (vetoBefore) {
    await db.query(
      "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
      [c.organization_id, p.id, vetoBefore],
    );
    logger.warn("[prospecting] contato vetado antes de reservar a vaga; a campanha segue", {
      organization_id: c.organization_id,
      campaign_id: c.id,
      error: vetoBefore,
    });
    return;
  }
  await db.query("begin");
  try {
    await db.query(
      "update prospecting_candidates set status='sending',attempted_at=now(),updated_at=now() where organization_id=$1 and id=$2",
      [c.organization_id, p.id],
    );
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [
        c.organization_id,
        c.id,
        proximoEnvioDaEsteiraFria(new Date(), cfg.interval_minutes, knobs),
      ],
    );
    // Reserve the shared channel budget before the external effect, including uncertain attempts.
    await recordSend(db, c.organization_id, channelLocal, now);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  const guard = {
    organizationId: c.organization_id,
    candidateId: p.id,
    conversationId: p.conversation_id,
  };
  try {
    await assertProspectingDelivery(admin, guard);
    await assertServiceBoundarySupabase(admin, boundary);
    const agent = (
      await db.query<{
        published_version_id: string;
        operation_revision: number | string;
        split_messages: boolean | null;
        split_max_chars: number | null;
      }>(
        "select a.published_version_id,a.operation_revision,v.split_messages,v.split_max_chars from ai_agents a left join ai_agent_versions v on v.organization_id=a.organization_id and v.id=a.published_version_id where a.organization_id=$1 and a.id=$2 and a.operation_mode='automatic' and a.paused_at is null and a.archived_at is null",
        [c.organization_id, cfg.agent_id],
      )
    ).rows[0];
    if (!agent?.published_version_id)
      throw new ProspectingError("Agent paused or without a published version.");
    const customization = await personalizacaoDaOrganizacao(db, c.organization_id);
    const site = siteEfetivo(p.data, new Date().toISOString());
    const strategy = site
      ? estrategiaDoCandidato(p.data, site, {
          ofertas: (cfg.ofertas ?? ["site"]) as OfertaDaCampanha[],
          nicho: c.search?.niche ?? p.data.category ?? "",
          sobrescritaVocabulario: customization.vocabulario ?? null,
          status: p.status,
        })
      : null;
    const onlyGreets = cfg.exit_offer !== "first_message";
    const generated = await gerarAbordagemDeFormulario(pool, llmEdgeConfigFromEnv(env), {
      tenantId: c.organization_id,
      agentId: cfg.agent_id,
      leadId: p.contact_id,
      instrucao: instrucaoDeAbordagemFria(
        cfg.instruction,
        cfg.qualification,
        blocoVozVendedor(customization) || undefined,
        strategy,
        onlyGreets,
      ),
      origem: "Company search",
      origemDaAbordagem: "prospeccao_fria",
      dados: onlyGreets
        ? montarDadosDeAbordagem(p.data, null, null)
        : montarDadosDeAbordagem(
            p.data,
            site,
            previaDoAgente(p.data, cfg.agent_id, cfg.briefing_editado_em),
          ),
    });
    if (!generated.ok)
      throw new ProspectingError(
        `The AI didn't produce an approach: ${generated.reason}.`,
        422,
        "candidato",
      );
    await assertProspectingDelivery(admin, guard);
    const authorization = await autorizarContatoParaIA(admin, {
      organizationId: c.organization_id,
      contactId: p.contact_id,
      reason: `campanha:${c.id}`,
    });
    if (!authorization.ok)
      throw new ProspectingError("Couldn't prepare the handling of the reply.");
    if (authorization.autorizou === false)
      throw new ProspectingError(
        "The AI can't serve this contact.",
        409,
        "candidato",
      );
    const mediaOmittedByLimit =
      cfg.midia_da_abordagem != null &&
      (await abordagensComMidiaDesde(
        db,
        c.organization_id,
        channelLocal,
        dayStartInTz(now, knobs.timezone),
      )) >= TETO_DIARIO_DE_MIDIA_POR_NUMERO;
    if (mediaOmittedByLimit)
      logger.info("[prospecting] teto diário de mídia do número atingido; a abordagem sai só com texto", {
        organization_id: c.organization_id,
        campaign_id: c.id,
        channel_session_id: channelLocal,
        teto: TETO_DIARIO_DE_MIDIA_POR_NUMERO,
      });
    const withMedia = cfg.midia_da_abordagem != null && !mediaOmittedByLimit;
    const marginOfOutput =
      withMedia && cfg.exit_offer === "first_message"
        ? comSaida("", locale, cfg.texto_da_saida).length
        : 0;
    const limitOfBubble = withMedia
      ? Math.min(agent.split_max_chars ?? 600, Math.max(80, TETO_DE_LEGENDA - marginOfOutput))
      : (agent.split_max_chars ?? 600);
    const baloes = splitForSend(
      generated.texto,
      withMedia ? true : (agent.split_messages ?? false),
      limitOfBubble,
      LIMIT_OF_BUBBLES_OF_OUTREACH,
    );
    if (baloes.length === 0) baloes.push("");
    if (cfg.exit_offer === "first_message") baloes[0] = comSaida(baloes[0]!, locale, cfg.texto_da_saida);
    const mediaPrepared = await prepararMidiaDaAbordagem(
      admin,
      withMedia ? cfg.midia_da_abordagem : null,
    );
    if (mediaPrepared && !mediaPrepared.ok) throw new ProspectingError(mediaPrepared.motivo);
    const media = mediaPrepared && mediaPrepared.ok ? mediaPrepared : null;
    let messageLocal: Message | undefined;
    let failedIn: Message | undefined;
    let stoppedIn: string | undefined;
    let threwIn: string | undefined;
    let delivered = 0;
    for (let i = 0; i < baloes.length; i++) {
      if (i > 0) {
        await sleep(
          (knobs.throttleMs ?? 1200) + Math.floor(Math.random() * (knobs.jitterMaxMs ?? 800)),
        );
        try {
          await assertProspectingContinuation(admin, {
            organizationId: c.organization_id,
            candidateId: p.id,
            conversationId: p.conversation_id,
          });
        } catch (error) {
          stoppedIn =
            error instanceof ProspectingError
              ? error.message
              : "The outreach was interrupted between message bubbles.";
          break;
        }
      }
      try {
        messageLocal = await sendMessageHandler(
          admin,
          {
            organization_id: c.organization_id,
            actor: { type: "ai_agent", id: p.id, agent_id: cfg.agent_id, role: "ai_operator" },
            requestId: pedidoDaProspeccao(p.id),
            serviceBoundary: boundary,
            ...(i === 0
              ? { internalMessageId: p.message_id, prospectingDelivery: guard }
              : {}),
            proactiveContext: { organizationId: c.organization_id, contactId: p.contact_id },
            agentOperation: {
              organizationId: c.organization_id,
              agentId: cfg.agent_id,
              versionId: agent.published_version_id,
              revision: String(agent.operation_revision),
            },
          },
          media && i === 0
            ? {
                conversation_id: p.conversation_id,
                type: media.tipo,
                ...(baloes[i] ? { body: baloes[i]! } : {}),
                media_url: media.url,
                media_mime: media.mime,
              }
            : {
                conversation_id: p.conversation_id,
                type: "text",
                body: baloes[i]!,
              },
        );
      } catch (error) {
        if (i === 0) throw error;
        threwIn = "A message after the first one couldn't be sent.";
        logger.warn("[prospecting] bolha seguinte lançou no envio; a abordagem parou aqui", {
          organization_id: c.organization_id,
          campaign_id: c.id,
          candidate_id: p.id,
          sent_bubbles: delivered,
          error: error instanceof Error ? error.message : String(error),
        });
        break;
      }
      if (!["sent", "delivered", "read"].includes(messageLocal.status)) {
        failedIn = messageLocal;
        break;
      }
      delivered++;
    }
    const sent = failedIn === undefined && stoppedIn === undefined && threwIn === undefined;
    if (failedIn) {
      await db.query(
        "update messages set status='failed' where organization_id=$1 and id=$2 and status in ('queued','sending')",
        [c.organization_id, failedIn.id ?? p.message_id],
      );
    }
    if (stoppedIn)
      logger.info("[prospecting] a conversa deixou de ser fria entre bolhas; a campanha segue", {
        organization_id: c.organization_id,
        campaign_id: c.id,
        candidate_id: p.id,
        sent_bubbles: delivered,
        reason: stoppedIn,
      });
    const contacted = delivered > 0;
    const isFirst = cfg.exit_offer === "first_message";
    await db.query(
      `update prospecting_candidates set status=$3,
        automatic_sends = case when $3 = 'sent' then 1 else automatic_sends end,
        exit_offered_at = case when $3 = 'sent' and ${isFirst} then now() else exit_offered_at end,
        error=$4, updated_at=now() where organization_id=$1 and id=$2`,
      [
        c.organization_id,
        p.id,
        contacted ? "sent" : "failed",
        contacted ? null : "Sending not confirmed. Check the conversation before resending.",
      ],
    );

    void audit({
      action: "prospecting.approach_sent",
      organizationId: c.organization_id,
      bypassedRls: true,
      resourceType: "prospecting_candidate",
      resourceId: p.id,
      metadata: {
        campaign_id: c.id,
        contact_id: p.contact_id,
        conversation_id: p.conversation_id,
        agent_id: cfg.agent_id,
        channel_session_id: channelLocal,
        sent,
        bubbles_sent: delivered,
        bubbles_total: baloes.length,
        ...(media ? { media_type: media.tipo } : {}),
        ...(mediaOmittedByLimit
          ? { media_omitted: "teto_diario_por_numero", media_daily_cap: TETO_DIARIO_DE_MIDIA_POR_NUMERO }
          : {}),
        ...(stoppedIn || threwIn ? { stopped_reason: stoppedIn ?? threwIn } : {}),
      },
      requestId: pedidoDaProspeccao(p.id),
    });
  } catch (error) {
    if (error instanceof OrgNaoOperanteError) {
      await db.query(
        "update prospecting_candidates set status='queued',updated_at=now() where organization_id=$1 and id=$2",
        [c.organization_id, p.id],
      );
      throw error;
    }
    await db.query(
      "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2",
      [
        c.organization_id,
        p.id,
        error instanceof ProspectingError
          ? error.message
          : "The outreach was interrupted. Check the agent, the connection and the history.",
      ],
    );
    throw error;
  }
}

const ORGS_WITH_PREPARATION_PENDING =
  "select pc.organization_id from prospecting_campaigns pc where pc.status in ('draft','paused') " +
  "and public.fn_org_operante(pc.organization_id) " +
  "and exists (select 1 from prospecting_candidates c where c.organization_id=pc.organization_id " +
  "and c.campaign_id=pc.id and c.selected is not false and c.status in ('new','queued') and (" +
  "(coalesce(pc.search->>'avaliar_site','true') <> 'false' and " +
  "nullif(trim(c.data->>'website'), '') is not null and (c.data->'site' is null " +
  `or (coalesce((c.data->'site'->>'provisorio')::boolean, false) ` +
  `and coalesce(nullif(c.data->'site'->>'tentativas', '')::int, 0) < ${LIMITE_TENTATIVAS} ` +
  `and coalesce(nullif(c.data->'site'->>'verificado_em', '')::timestamptz, 'epoch'::timestamptz) <= now() - interval '${INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN} minutes'))) ` +
  "or (coalesce(pc.search->>'avaliar_site','true') <> 'false' and coalesce(pc.search->>'gerar_previa','false') = 'true' and c.data->'previa' is null " +
  "and ((c.data->'site' is not null and not coalesce((c.data->'site'->>'provisorio')::boolean, false)) " +
  "or (c.data->'site' is null and nullif(trim(c.data->>'website'), '') is null))) " +
  "or (nullif(trim(c.data->>'phone'), '') is not null and c.data->'whatsapp' is null " +
  "and exists (select 1 from channel_sessions s where s.organization_id=pc.organization_id " +
  "and s.provider = any($1::text[]) and s.status='WORKING' and s.archived_at is null)))) " +
  "group by pc.organization_id order by min(pc.updated_at) limit 20";

const DEADLINE_OF_PREPARATION_MS = 100_000;

export async function tickProspecting(pool: pg.Pool, admin: SupabaseClient, requestId?: string) {
  const { rows: organizations } = await pool.query<{ organization_id: string }>(
    "select pc.organization_id from prospecting_campaigns pc where (pc.status='running' or pc.search_status in ('starting','running')) and public.fn_org_operante(pc.organization_id) group by pc.organization_id order by min(pc.updated_at) limit 20",
  );
  // Separate second query (the first one does not change): organizations with only a draft/paused state.
  // Fail-open: if it fails, organizations already running continue as before.
  let onlyPreparation: string[] = [];
  try {
    const check = await moduloLigado(admin, "conferir_whatsapp");
    onlyPreparation = (
      await pool.query<{ organization_id: string }>(ORGS_WITH_PREPARATION_PENDING, [
        check ? provedoresQueConferemNumero() : [],
      ])
    ).rows.map((r) => r.organization_id);
  } catch (error) {
    logger.error("[prospecting] consulta das organizações a preparar falhou", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const deadline = Date.now() + 180000;
  let processed = 0;
  for (const { organization_id: org } of organizations) {
    if (Date.now() >= deadline) break;
    try {
      await withProspectingLock(pool, org, async (db) => {
        await db.query(
          "update prospecting_campaigns set search_status='unknown',error='Busca sem confirmação. Consulte o histórico no provedor antes de repetir.',updated_at=now() where organization_id=$1 and search_status='starting' and created_at<now()-interval '2 minutes'",
          [org],
        );
        await db.query(
          "update prospecting_candidates set status='failed',error='Execução interrompida; envio não será repetido automaticamente.',updated_at=now() where organization_id=$1 and status='sending' and attempted_at<now()-interval '10 minutes'",
          [org],
        );
        const searches = (
          await db.query<Campaign>(
            "select * from prospecting_campaigns where organization_id=$1 and search_status='running' order by created_at limit 2",
            [org],
          )
        ).rows;
        for (const c of searches) {
          try {
            await synchronizeSearch(db, admin, c);
          } catch (error) {
            await db.query(
              "update prospecting_campaigns set error=$3,updated_at=now() where organization_id=$1 and id=$2",
              [
                org,
                c.id,
                error instanceof ProspectingError
                  ? error.message
                  : "Failed to look up the results. The next round will try again.",
              ],
            );
          }
        }
        const running = (
          await db.query<Campaign>(
            "select * from prospecting_campaigns where organization_id=$1 and status='running' order by next_send_at,id",
            [org],
          )
        ).rows;
        for (const chosen of running) {
          if (Date.now() >= deadline) break;
          const c = (
            await db.query<Campaign>(
              "select * from prospecting_campaigns where organization_id=$1 and status='running' and id=$2",
              [org, chosen.id],
            )
          ).rows[0];
          if (!c) continue;
          try {
            await sendNextCandidate(pool, db, admin, c);
          } catch (error) {
            if (error instanceof OrgNaoOperanteError) {
              logger.info("[prospecting] organização parada no envio; a campanha segue", {
                organization_id: org,
                campaign_id: c.id,
              });
              return;
            }
            const doCandidato =
              error instanceof ProspectingError && error.escopo === "candidato";
            const reasonLocal =
              error instanceof ProspectingError
                ? error.message
                : "Unexpected failure while sending. Check the history before resuming.";

            if (error instanceof CanalReconectandoError) {
              const since = c.channel_down_since
                ? new Date(c.channel_down_since).getTime()
                : null;
              if (since !== null && Date.now() - since >= TETO_DO_ADIAMENTO_MS) {
                await db.query(
                  "update prospecting_campaigns set status='paused',error=$3,channel_down_since=null,updated_at=now() where organization_id=$1 and id=$2",
                  [org, c.id, MSG_CANAL_DESCONECTADO],
                );
                logger.warn("[prospecting] reconexão além do teto; a campanha foi pausada", {
                  organization_id: org,
                  campaign_id: c.id,
                  esperando_desde: c.channel_down_since,
                  teto_ms: TETO_DO_ADIAMENTO_MS,
                });
              } else {
                await db.query(
                  "update prospecting_campaigns set next_send_at=greatest(next_send_at,$3),channel_down_since=coalesce(channel_down_since,now()),updated_at=now() where organization_id=$1 and id=$2",
                  [org, c.id, new Date(Date.now() + error.retomarEmMs)],
                );
                logger.info("[prospecting] conexão reconectando; o envio foi adiado e a campanha segue", {
                  organization_id: org,
                  campaign_id: c.id,
                  error: error.message,
                  retomar_em_ms: error.retomarEmMs,
                });
              }
            } else if (doCandidato) {
              await db.query(
                "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and campaign_id=$2 and status='sending'",
                [org, c.id, reasonLocal],
              );
              logger.warn("[prospecting] candidato falhou; a campanha segue", {
                organization_id: org,
                campaign_id: c.id,
                error: reasonLocal,
              });
            } else {
              await db.query(
                "update prospecting_campaigns set status='paused',error=$3,updated_at=now() where organization_id=$1 and id=$2",
                [org, c.id, reasonLocal],
              );
            }
          }
        }
        await db.query(
          "update prospecting_campaigns set updated_at=now() where organization_id=$1 and (status='running' or search_status='running')",
          [org],
        );
        processed++;
      });
    } catch (error) {
      if (!(error instanceof ProspectingError && error.status === 409))
        logger.error("[prospecting] rodada falhou", {
          organization_id: org,
          error: error instanceof Error ? error.message : String(error),
        });
    }
  }
  const toPrepare = [...new Set([...organizations.map((o) => o.organization_id), ...onlyPreparation])];
  for (const org of toPrepare) {
    if (Date.now() >= deadline) break;
    try {
      await prepararCandidatos(
        pool,
        admin,
        org,
        requestId ?? randomUUID(),
        Math.min(deadline, Date.now() + DEADLINE_OF_PREPARATION_MS),
      );
    } catch (error) {
      logger.error("[prospecting] preparo automático falhou", {
        organization_id: org,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { processed };
}
