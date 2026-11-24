/**
 * GET|POST /api/v1/webhooks/meta-lead-ads/[token] — the lead from Meta's
 * instant form entering the pipeline (issue #3768, slices 1 and 1-bis).
 */
import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok, comIdDaRequisicao } from "@/lib/api/wrappers";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { appDaMeta } from "@/lib/channels/meta/app";
import { verificationChallenge } from "@/lib/channels/meta/webhook";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { registrarCaptacao, type MotivoDaRecusa } from "@/lib/webhooks/captacao";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { CABECALHO_DA_ASSINATURA_DA_META, assinaturaDaMetaConfere, idadeDoSinal } from "@/lib/leads/lead-ads/assinatura";
import { entradaDoLeadDoFormulario, type FonteDoLeadAds } from "@/lib/leads/lead-ads/entrada";
import {
  leadComRespostas,
  lerLeadsDoFormularioMeta,
  type LeadDoFormulario,
  type MotivoDoDescarte,
} from "@/lib/leads/lead-ads/payload";
import { buscarRespostasDoLead, type ResultadoDaBusca } from "@/lib/leads/lead-ads/respostas-na-meta";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ token: string }>;
}

/**
 * Body ceiling. Meta's form is small (three to twenty answers), so
 * 1 MB is wide slack — and it is the same ceiling as billing, so there aren't two …
 */
const BODY_LIMIT = 1_048_576;

/**
 * Ceiling of deliveries per minute per address. The route is public and reads the database before
 * the signature; the ceiling cuts off whoever hammers it.
 */
const DELIVERIES_PER_MINUTE = 300;

/**
 * The reason an ignored lead appears in the "Leads received" screen. Only the
 * ignored ones that HAVE a owning source get in there:
 */
const REASON_ON_SCREEN: Partial<Record<string, MotivoDaRecusa>> = {
  sem_field_data: "lead_ads_sem_respostas",
  sem_respostas_na_meta: "lead_ads_busca_falhou",
  pagina_desligada: "lead_ads_fonte_pausada",
};

/** What the source needs to have for the door to work, whether it comes from the path or the page. */
interface DoorSource {
  id: string;
  nome: string;
  organizationId: string;
  funilId: string;
  etapaId: string;
  /** The page it represents; `null` = it claims none. */
  pageId: string | null;
  /** Source option (migration 9320): fetch the answers, OFF by default. */
  buscaLigada: boolean;
  /** Encrypted; decrypted once per delivery, never returned. */
  tokenCifrado: string | null;
  ativa: boolean;
}

const SOURCE_COLUMNS =
  "id, name, organization_id, default_pipeline_id, default_stage_id, is_active, " +
  "meta_page_id, meta_lead_retrieval, meta_page_token_encrypted";

function doorSource(row: Record<string, unknown>): DoorSource {
  return {
    id: row.id as string,
    nome: (row.name as string | null) ?? "Meta form",
    organizationId: row.organization_id as string,
    funilId: row.default_pipeline_id as string,
    etapaId: row.default_stage_id as string,
    pageId: (row.meta_page_id as string | null) ?? null,
    buscaLigada: row.meta_lead_retrieval === true,
    tokenCifrado: (row.meta_page_token_encrypted as string | null) ?? null,
    ativa: row.is_active === true,
  };
}

function asLeadAdsSource(source: DoorSource): FonteDoLeadAds {
  return {
    id: source.id,
    organizationId: source.organizationId,
    nome: source.nome,
    funilId: source.funilId,
    etapaId: source.etapaId,
  };
}

/**
 * Why a lead was IGNORED — the door's vocabulary, wider than the
 * parser's: this is where the decision that depends on the source configuration lives.
 */
type IgnoredReason =
  | MotivoDoDescarte
  /** The notification did not bring the answers and fetching is off on this source. */
  | "sem_field_data"
  /** Fetching is on and returned no answers: see `detalhe`. */
  | "sem_respostas_na_meta"
  /** No source claims the notification's page. */
  | "pagina_sem_dono"
  /** The source that owns the page has its switch off. */
  | "pagina_desligada";

interface IgnoredLead {
  leadgen_id: string | null;
  motivo: IgnoredReason;
  /** Short diagnostic with no PII. It only goes in when it exists, so the body does not lie. */
  detalhe?: string;
}

/** The ignored one that has an owning source — and therefore appears in "Leads received". */
interface IgnoredWithOwner {
  lead: LeadDoFormulario;
  fonte: DoorSource;
  ignorado: IgnoredLead;
}

/** `GET` — the URL verification handshake. */
export async function GET(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  // `ctx.params` is read even unused: in App Router the path parameter composes the
  // route, and ignoring it would leave an implicit `await` for whoever reads later.
  await ctx.params;
  const { verifyToken } = await appDaMeta();
  const challenge = verificationChallenge(req.nextUrl.searchParams, verifyToken ?? "");
  // The refusal goes out through `fail()` (X-Request-Id in the log, #3971): the platform only
  // checks the body of the 200 response, so the JSON envelope changes nothing for it.
  if (challenge === null) return fail("forbidden", "verify_token doesn't match.", 403);

  // Plain text, without our API's `{data:…}` wrapper: the platform compares the
  // body with the challenge it sent, and a JSON envelope fails the URL. …
  return comIdDaRequisicao(
    new NextResponse(challenge, {
      status: 200,
      headers: { "content-type": "text/plain" },
    }),
    req,
  );
}

export async function POST(req: NextRequest, { params }: RouteCtx) {
  const requestId = randomUUID();
  const { token } = await params;

  const rateLimit = await checkRateLimit(`meta_lead_ads:${token}`, DELIVERIES_PER_MINUTE, 60);
  if (!rateLimit.allowed) {
    return fail("rate_limited", "Too many requests.", 429, { requestId, headers: { "Retry-After": "60" } });
  }
  const admin = createAdminClient();

  // The path's source is the ADDRESS, not the lead owner (see the header, §2).
  const { data: tokenSource, error: sourceError } = await admin
    .from("webhook_sources")
    .select(SOURCE_COLUMNS)
    .eq("path_token", token)
    .maybeSingle();
  if (sourceError) {
    logger.error("[lead-ads] fonte do webhook não pôde ser lida", {
      request_id: requestId,
      error_code: sourceError.code,
    });
    return fail("internal_error", "Couldn't read the source.", 500, { requestId });
  }
  if (!tokenSource || (tokenSource as unknown as Record<string, unknown>).is_active !== true) {
    // 404 for an unknown token AND for a source that is off, with the same sentence:
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }
  const urlSource = doorSource(tokenSource as unknown as Record<string, unknown>);

  if (Number(req.headers.get("content-length") ?? "0") > BODY_LIMIT) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }
  const body = await req.text();
  if (Buffer.byteLength(body, "utf8") > BODY_LIMIT) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }

  // The signature comes FIRST and over the RAW body — before any parse,
  // because parsing an untrusted body only to refuse it later is work for free. …
  const { appSecret } = await appDaMeta();
  const signatureRefusal = assinaturaDaMetaConfere(
    body,
    req.headers.get(CABECALHO_DA_ASSINATURA_DA_META),
    appSecret ?? null,
  );
  if (signatureRefusal !== null) {
    // A trace with the REASON and without the body: the body belongs to whoever did not authenticate, and
    // it may carry a third party's PII.
    logger.warn("[lead-ads] entrega recusada na assinatura", {
      request_id: requestId,
      webhook_source_id: urlSource.id,
      motivo: signatureRefusal,
    });
    // The refusal stays in the audit trail of the ADDRESS's organization (the only one proven
    // here, by the `path_token`), with the same action as the form capture.
    await audit({
      action: "webhook.inbound_invalid_signature",
      organizationId: urlSource.organizationId,
      resourceType: "webhook_source",
      resourceId: urlSource.id,
      requestId,
      metadata: { reason: signatureRefusal, porta: "meta_lead_ads" },
    });
    return fail("unauthorized", signatureRefusal, 401, { requestId });
  }

  const leitura = lerLeadsDoFormularioMeta(body);
  if (!leitura.ok) {
    // 400 and not 200: JSON outside the contract is not "an event that does not interest us",
    // it is the wire having changed — and this route's generous 200 exists for the second …
    return fail("invalid_request", "invalid_json", 400, { requestId });
  }

  // ─── Whose each lead is: the page rules (§2) ─────────────────────────────
  const ownersByPage = await sourcesForPages(
    admin,
    leitura.leads.map((l) => l.pageId),
    requestId,
  );
  if (ownersByPage === null) {
    return fail("internal_error", "Couldn't read the page's source.", 500, { requestId });
  }

  const now = new Date();
  const ignored: IgnoredLead[] = leitura.descartados.map((d) => ({
    leadgen_id: d.leadgenId,
    motivo: d.motivo,
  }));

  /** Token decrypted per source, once per delivery (decryption is an RPC). */
  const tokensDecifrados = new Map<string, string | null>();

  const toEnter: Array<{ lead: LeadDoFormulario; fonte: DoorSource; atrasoSegundos: number | null }> = [];
  const withOwner: IgnoredWithOwner[] = [];

  for (const lead of leitura.leads) {
    const source = leadOwner(lead, urlSource, ownersByPage);
    if (source === null) {
      ignored.push({ leadgen_id: lead.leadgenId, motivo: "pagina_sem_dono" });
      continue;
    }
    if (!source.ativa) {
      // The page has an owner and the owner is off: nothing is written, and the reason is
      // different — whoever turned the source off needs to see this in the response.
      const ignoredLead: IgnoredLead = { leadgen_id: lead.leadgenId, motivo: "pagina_desligada" };
      ignored.push(ignoredLead);
      withOwner.push({ lead, fonte: source, ignorado: ignoredLead });
      continue;
    }

    let complete = lead;
    if (complete.respostas.length === 0) {
      const busca = await completeAnswers(admin, source, lead, tokensDecifrados);
      if (!busca.ok) {
        // The lead does NOT come in with invented data. The reason is named, and `detalhe`
        // only exists when there is something to say (HTTP status, no token, time).
        const ignoredLead: IgnoredLead =
          busca.motivo === "busca_desligada"
            ? { leadgen_id: lead.leadgenId, motivo: "sem_field_data" }
            : {
                leadgen_id: lead.leadgenId,
                motivo: "sem_respostas_na_meta",
                ...(busca.detalhe ? { detalhe: `${busca.motivo}:${busca.detalhe}` } : { detalhe: busca.motivo }),
              };
        ignored.push(ignoredLead);
        withOwner.push({ lead, fonte: source, ignorado: ignoredLead });
        logger.warn("[lead-ads] aviso sem as respostas do formulário", {
          request_id: requestId,
          webhook_source_id: source.id,
          leadgen_id: lead.leadgenId,
          motivo: busca.motivo,
          detalhe: busca.detalhe ?? null,
        });
        continue;
      }
      complete = leadComRespostas(lead, busca.respostas);
    }

    const age = idadeDoSinal(lead.entradaEm, now);
    if (age.atrasada) {
      logger.info("[lead-ads] entrega recebida com atraso — entra e fica marcada", {
        request_id: requestId,
        webhook_source_id: source.id,
        leadgen_id: lead.leadgenId,
        idade_segundos: age.segundos,
      });
    }
    // Only the LATE delivery carries the stamp: the field name is "received with
    // a delay of N seconds", and writing `0` on an on-time delivery would make every lead …
    toEnter.push({ lead: complete, fonte: source, atrasoSegundos: age.atrasada ? age.segundos : null });
  }

  for (const { lead, fonte: source, ignorado: ignoredLead } of withOwner) {
    // Whoever operates the source sees the lead the platform announced and that did not come in, with the
    // reason, in the "Leads received" screen — without opening a server log.
    await registrarCaptacao(admin, {
      organizationId: source.organizationId,
      webhookSourceId: source.id,
      sourceName: source.nome,
      outcome: "recusado",
      rejectReason: REASON_ON_SCREEN[ignoredLead.motivo] ?? null,
      fields: {
        leadgen_id: lead.leadgenId,
        ...(lead.pageId ? { page_id: lead.pageId } : {}),
        ...(ignoredLead.detalhe ? { detalhe: ignoredLead.detalhe } : {}),
      },
      requestId,
    });
  }

  const leads: Array<{
    leadgen_id: string;
    desfecho: string;
    lead_id: string | null;
    contato_id: string | null;
  }> = [];
  for (const entrada of toEnter) {
    try {
      const result = await entradaDoLeadDoFormulario(
        admin,
        asLeadAdsSource(entrada.fonte),
        entrada.lead,
        requestId,
        { atrasoSegundos: entrada.atrasoSegundos },
      );
      leads.push({
        leadgen_id: result.leadgenId,
        desfecho: result.desfecho,
        lead_id: result.leadId,
        contato_id: result.contatoId,
      });
    } catch (error) {
      // The refusal is already in `webhook_lead_captures` (with the human reason) and in the
      // log; the status is the error's so that whoever debugs the source sees which one it is.
      if (error instanceof ApiError) {
        return fail(error.code, error.message ?? "recusado", error.status, { requestId });
      }
      throw error;
    }
  }

  for (const ignoredLead of ignored) {
    // The discard is NAMED and stays recorded: a lead the platform announced and that
    // did not come in is the information whoever operates the campaign needs to have.
    logger.warn("[lead-ads] lead ignorado antes da escrita", {
      request_id: requestId,
      webhook_source_id: urlSource.id,
      leadgen_id: ignoredLead.leadgen_id,
      motivo: ignoredLead.motivo,
      detalhe: ignoredLead.detalhe ?? null,
    });
  }

  return ok(
    {
      recebido: true,
      leads,
      // Empty on a good delivery: it is the list that answers "the platform announced it and it did not
      // come in" without making anyone open the log.
      ignorados: ignored,
    },
    { requestId },
  );
}

/** The sources that claim this delivery's pages, by `page_id`. */
async function sourcesForPages(
  admin: ReturnType<typeof createAdminClient>,
  pageIds: Array<string | null>,
  requestId: string,
): Promise<Map<string, DoorSource> | null> {
  const procuradas = [...new Set(pageIds.filter((p): p is string => Boolean(p)))];
  if (procuradas.length === 0) return new Map();

  const { data, error } = await admin
    .from("webhook_sources")
    .select(SOURCE_COLUMNS)
    .in("meta_page_id", procuradas);
  if (error) {
    logger.error("[lead-ads] fontes das páginas do aviso não puderam ser lidas", {
      request_id: requestId,
      error_code: error.code,
    });
    return null;
  }
  const byPage = new Map<string, DoorSource>();
  for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
    const source = doorSource(row);
    if (source.pageId) byPage.set(source.pageId, source);
  }
  return byPage;
}

/** The lead's owner — the three rules of the header (§2), in this order. */
function leadOwner(
  lead: LeadDoFormulario,
  urlSource: DoorSource,
  ownersByPage: Map<string, DoorSource>,
): DoorSource | null {
  const owner = lead.pageId ? ownersByPage.get(lead.pageId) : undefined;
  if (owner) return owner;
  // Rule 2: the token's source only inherits when it claims no page —
  // it is the single-page configuration, the one of whoever never filled the column.
  if (urlSource.pageId === null) return urlSource;
  return null;
}

/** Completes a lead's answers through the authenticated fetch. */
async function completeAnswers(
  admin: ReturnType<typeof createAdminClient>,
  source: DoorSource,
  lead: LeadDoFormulario,
  cache: Map<string, string | null>,
): Promise<ResultadoDaBusca> {
  if (!source.buscaLigada) return { ok: false, motivo: "busca_desligada" };
  if (!source.tokenCifrado) return { ok: false, motivo: "sem_token_da_pagina" };

  let token = cache.get(source.id);
  if (token === undefined) {
    token = await decryptWebhookSecret(admin, source.tokenCifrado);
    cache.set(source.id, token);
  }
  // A token that does not decrypt is `token_indecifravel` — "cannot be read" has the same
    // outcome as "has none": nothing comes in, and the reason says which of the two it was.
  if (!token) return { ok: false, motivo: "token_indecifravel" };

  return buscarRespostasDoLead({ leadgenId: lead.leadgenId, token });
}
