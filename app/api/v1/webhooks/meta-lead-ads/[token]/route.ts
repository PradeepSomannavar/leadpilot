/**
 * GET|POST /api/v1/webhooks/meta-lead-ads/[token] — o lead do formulário
 * instantâneo da Meta entrando no funil (issue #3768, fatias 1 e 1-bis).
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
 * Teto do corpo. O formulário da Meta é pequeno (três a vinte respostas), então
 * 1 MB é folga larga — e é o mesmo teto da cobrança, para não existirem dois …
 */
const LIMITE_DO_CORPO = 1_048_576;

/**
 * Teto de entregas por minuto por endereço. A rota é pública e lê o banco antes
 * da assinatura; o teto corta quem martela.
 */
const ENTREGAS_POR_MINUTO = 300;

/**
 * O motivo do lead ignorado, como a tela "Leads recebidos" o mostra. Só os
 * ignorados que TÊM fonte dona entram lá:
 */
const MOTIVO_NA_TELA: Partial<Record<string, MotivoDaRecusa>> = {
  sem_field_data: "lead_ads_sem_respostas",
  sem_respostas_na_meta: "lead_ads_busca_falhou",
  pagina_desligada: "lead_ads_fonte_pausada",
};

/** O que a fonte precisa ter para a porta funcionar, venha do path ou da página. */
interface FonteDaPorta {
  id: string;
  nome: string;
  organizationId: string;
  funilId: string;
  etapaId: string;
  /** A página que ela representa; `null` = não reivindica nenhuma. */
  pageId: string | null;
  /** Opção da fonte (migration 9320): buscar as respostas, DESLIGADA por padrão. */
  buscaLigada: boolean;
  /** Cifrado; decifrado uma vez por entrega, nunca devolvido. */
  tokenCifrado: string | null;
  ativa: boolean;
}

const COLUNAS_DA_FONTE =
  "id, name, organization_id, default_pipeline_id, default_stage_id, is_active, " +
  "meta_page_id, meta_lead_retrieval, meta_page_token_encrypted";

function fonteDaPorta(linha: Record<string, unknown>): FonteDaPorta {
  return {
    id: linha.id as string,
    nome: (linha.name as string | null) ?? "Meta form",
    organizationId: linha.organization_id as string,
    funilId: linha.default_pipeline_id as string,
    etapaId: linha.default_stage_id as string,
    pageId: (linha.meta_page_id as string | null) ?? null,
    buscaLigada: linha.meta_lead_retrieval === true,
    tokenCifrado: (linha.meta_page_token_encrypted as string | null) ?? null,
    ativa: linha.is_active === true,
  };
}

function comoFonteDoLead(fonte: FonteDaPorta): FonteDoLeadAds {
  return {
    id: fonte.id,
    organizationId: fonte.organizationId,
    nome: fonte.nome,
    funilId: fonte.funilId,
    etapaId: fonte.etapaId,
  };
}

/**
 * Por que um lead foi IGNORADO — o vocabulário da porta, mais largo que o do
 * parser: é aqui que mora a decisão que depende da configuração da fonte.
 */
type MotivoDoIgnorado =
  | MotivoDoDescarte
  /** O aviso não trouxe as respostas e a busca está desligada nesta fonte. */
  | "sem_field_data"
  /** A busca está ligada e não devolveu respostas: ver o `detalhe`. */
  | "sem_respostas_na_meta"
  /** Nenhuma fonte reivindica a página do aviso. */
  | "pagina_sem_dono"
  /** A fonte dona da página está com o interruptor desligado. */
  | "pagina_desligada";

interface LeadIgnorado {
  leadgen_id: string | null;
  motivo: MotivoDoIgnorado;
  /** Diagnóstico curto e sem PII. Só entra quando existe, para o corpo não mentir. */
  detalhe?: string;
}

/** O ignorado que tem fonte dona — e por isso aparece em "Leads recebidos". */
interface IgnoradoComDona {
  lead: LeadDoFormulario;
  fonte: FonteDaPorta;
  ignorado: LeadIgnorado;
}

/** `GET` — o handshake de verificação da URL. */
export async function GET(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  // `ctx.params` é lido mesmo sem uso: em App Router o parâmetro do path compõe a
  // rota, e ignorá-lo deixaria um `await` implícito para quem ler depois.
  await ctx.params;
  const { verifyToken } = await appDaMeta();
  const challenge = verificationChallenge(req.nextUrl.searchParams, verifyToken ?? "");
  // A recusa sai pelo `fail()` (X-Request-Id no log, #3971): a plataforma só
  // confere o corpo da resposta 200, então o envelope JSON não muda nada para ela.
  if (challenge === null) return fail("forbidden", "verify_token doesn't match.", 403);

  // Texto puro, sem o wrapper `{data:…}` da nossa API: a plataforma compara o
  // corpo com o desafio que enviou, e um envelope JSON reprova a URL. …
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

  const limite = await checkRateLimit(`meta_lead_ads:${token}`, ENTREGAS_POR_MINUTO, 60);
  if (!limite.allowed) {
    return fail("rate_limited", "Too many requests.", 429, { requestId, headers: { "Retry-After": "60" } });
  }
  const admin = createAdminClient();

  // A fonte do path é o ENDEREÇO, não o dono do lead (ver o cabeçalho, §2).
  const { data: fonteDoToken, error: erroDaFonte } = await admin
    .from("webhook_sources")
    .select(COLUNAS_DA_FONTE)
    .eq("path_token", token)
    .maybeSingle();
  if (erroDaFonte) {
    logger.error("[lead-ads] fonte do webhook não pôde ser lida", {
      request_id: requestId,
      error_code: erroDaFonte.code,
    });
    return fail("internal_error", "Couldn't read the source.", 500, { requestId });
  }
  if (!fonteDoToken || (fonteDoToken as unknown as Record<string, unknown>).is_active !== true) {
    // 404 para token desconhecido E para fonte desligada, com a mesma frase:
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }
  const fonteDaUrl = fonteDaPorta(fonteDoToken as unknown as Record<string, unknown>);

  if (Number(req.headers.get("content-length") ?? "0") > LIMITE_DO_CORPO) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }
  const corpo = await req.text();
  if (Buffer.byteLength(corpo, "utf8") > LIMITE_DO_CORPO) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }

  // A assinatura vem PRIMEIRO e sobre o corpo CRU — antes de qualquer parse,
  // porque parsear corpo não confiável para depois recusá-lo é trabalho de graça. …
  const { appSecret } = await appDaMeta();
  const recusaDaAssinatura = assinaturaDaMetaConfere(
    corpo,
    req.headers.get(CABECALHO_DA_ASSINATURA_DA_META),
    appSecret ?? null,
  );
  if (recusaDaAssinatura !== null) {
    // Rastro com o MOTIVO e sem o corpo: o corpo é de quem não se autenticou, e
    // ele pode carregar PII de terceiro.
    logger.warn("[lead-ads] entrega recusada na assinatura", {
      request_id: requestId,
      webhook_source_id: fonteDaUrl.id,
      motivo: recusaDaAssinatura,
    });
    // A recusa fica na auditoria da organização do ENDEREÇO (a única provada
    // aqui, pelo `path_token`), com a mesma ação da captação por formulário.
    await audit({
      action: "webhook.inbound_invalid_signature",
      organizationId: fonteDaUrl.organizationId,
      resourceType: "webhook_source",
      resourceId: fonteDaUrl.id,
      requestId,
      metadata: { reason: recusaDaAssinatura, porta: "meta_lead_ads" },
    });
    return fail("unauthorized", recusaDaAssinatura, 401, { requestId });
  }

  const leitura = lerLeadsDoFormularioMeta(corpo);
  if (!leitura.ok) {
    // 400 e não 200: JSON fora do contrato não é "evento que não nos interessa",
    // é o fio ter mudado — e o 200 generoso desta rota existe para o segundo …
    return fail("invalid_request", "invalid_json", 400, { requestId });
  }

  // ─── De quem é cada lead: a página manda (§2) ─────────────────────────────
  const donasPorPagina = await fontesDasPaginas(
    admin,
    leitura.leads.map((l) => l.pageId),
    requestId,
  );
  if (donasPorPagina === null) {
    return fail("internal_error", "Couldn't read the page's source.", 500, { requestId });
  }

  const agora = new Date();
  const ignorados: LeadIgnorado[] = leitura.descartados.map((d) => ({
    leadgen_id: d.leadgenId,
    motivo: d.motivo,
  }));

  /** Token decifrado por fonte, uma vez por entrega (a decifra é uma RPC). */
  const tokensDecifrados = new Map<string, string | null>();

  const aEntrar: Array<{ lead: LeadDoFormulario; fonte: FonteDaPorta; atrasoSegundos: number | null }> = [];
  const comDona: IgnoradoComDona[] = [];

  for (const lead of leitura.leads) {
    const fonte = donaDoLead(lead, fonteDaUrl, donasPorPagina);
    if (fonte === null) {
      ignorados.push({ leadgen_id: lead.leadgenId, motivo: "pagina_sem_dono" });
      continue;
    }
    if (!fonte.ativa) {
      // A página tem dona e a dona está desligada: nada é escrito, e o motivo é
      // outro — quem desligou a fonte precisa ver isso na resposta.
      const ignorado: LeadIgnorado = { leadgen_id: lead.leadgenId, motivo: "pagina_desligada" };
      ignorados.push(ignorado);
      comDona.push({ lead, fonte, ignorado });
      continue;
    }

    let completo = lead;
    if (completo.respostas.length === 0) {
      const busca = await completarRespostas(admin, fonte, lead, tokensDecifrados);
      if (!busca.ok) {
        // O lead NÃO entra com dado inventado. O motivo é nomeado, e o `detalhe`
        // só existe quando há o que dizer (status HTTP, sem token, tempo).
        const ignorado: LeadIgnorado =
          busca.motivo === "busca_desligada"
            ? { leadgen_id: lead.leadgenId, motivo: "sem_field_data" }
            : {
                leadgen_id: lead.leadgenId,
                motivo: "sem_respostas_na_meta",
                ...(busca.detalhe ? { detalhe: `${busca.motivo}:${busca.detalhe}` } : { detalhe: busca.motivo }),
              };
        ignorados.push(ignorado);
        comDona.push({ lead, fonte, ignorado });
        logger.warn("[lead-ads] aviso sem as respostas do formulário", {
          request_id: requestId,
          webhook_source_id: fonte.id,
          leadgen_id: lead.leadgenId,
          motivo: busca.motivo,
          detalhe: busca.detalhe ?? null,
        });
        continue;
      }
      completo = leadComRespostas(lead, busca.respostas);
    }

    const idade = idadeDoSinal(lead.entradaEm, agora);
    if (idade.atrasada) {
      logger.info("[lead-ads] entrega recebida com atraso — entra e fica marcada", {
        request_id: requestId,
        webhook_source_id: fonte.id,
        leadgen_id: lead.leadgenId,
        idade_segundos: idade.segundos,
      });
    }
    // Só a entrega ATRASADA carrega o carimbo: o nome do campo é "recebido com
    // atraso de N segundos", e gravar `0` numa entrega no prazo faria todo lead …
    aEntrar.push({ lead: completo, fonte, atrasoSegundos: idade.atrasada ? idade.segundos : null });
  }

  for (const { lead, fonte, ignorado } of comDona) {
    // Quem opera a fonte vê o lead que a plataforma avisou e não entrou, com o
    // motivo, na tela "Leads recebidos" — sem abrir log de servidor.
    await registrarCaptacao(admin, {
      organizationId: fonte.organizationId,
      webhookSourceId: fonte.id,
      sourceName: fonte.nome,
      outcome: "recusado",
      rejectReason: MOTIVO_NA_TELA[ignorado.motivo] ?? null,
      fields: {
        leadgen_id: lead.leadgenId,
        ...(lead.pageId ? { page_id: lead.pageId } : {}),
        ...(ignorado.detalhe ? { detalhe: ignorado.detalhe } : {}),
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
  for (const entrada of aEntrar) {
    try {
      const resultado = await entradaDoLeadDoFormulario(
        admin,
        comoFonteDoLead(entrada.fonte),
        entrada.lead,
        requestId,
        { atrasoSegundos: entrada.atrasoSegundos },
      );
      leads.push({
        leadgen_id: resultado.leadgenId,
        desfecho: resultado.desfecho,
        lead_id: resultado.leadId,
        contato_id: resultado.contatoId,
      });
    } catch (erro) {
      // A recusa já está em `webhook_lead_captures` (com o motivo de gente) e no
      // log; o status é o do erro para que quem depura a fonte veja qual é.
      if (erro instanceof ApiError) {
        return fail(erro.code, erro.message ?? "recusado", erro.status, { requestId });
      }
      throw erro;
    }
  }

  for (const ignorado of ignorados) {
    // O descarte é NOMEADO e fica registrado: um lead que a plataforma avisou e
    // não entrou é a informação que quem opera a campanha precisa ter.
    logger.warn("[lead-ads] lead ignorado antes da escrita", {
      request_id: requestId,
      webhook_source_id: fonteDaUrl.id,
      leadgen_id: ignorado.leadgen_id,
      motivo: ignorado.motivo,
      detalhe: ignorado.detalhe ?? null,
    });
  }

  return ok(
    {
      recebido: true,
      leads,
      // Vazio na entrega boa: é a lista que responde "a plataforma avisou e não
      // entrou" sem obrigar ninguém a abrir o log.
      ignorados,
    },
    { requestId },
  );
}

/** As fontes que reivindicam as páginas desta entrega, por `page_id`. */
async function fontesDasPaginas(
  admin: ReturnType<typeof createAdminClient>,
  pageIds: Array<string | null>,
  requestId: string,
): Promise<Map<string, FonteDaPorta> | null> {
  const procuradas = [...new Set(pageIds.filter((p): p is string => Boolean(p)))];
  if (procuradas.length === 0) return new Map();

  const { data, error } = await admin
    .from("webhook_sources")
    .select(COLUNAS_DA_FONTE)
    .in("meta_page_id", procuradas);
  if (error) {
    logger.error("[lead-ads] fontes das páginas do aviso não puderam ser lidas", {
      request_id: requestId,
      error_code: error.code,
    });
    return null;
  }
  const mapa = new Map<string, FonteDaPorta>();
  for (const linha of (data ?? []) as unknown as Array<Record<string, unknown>>) {
    const fonte = fonteDaPorta(linha);
    if (fonte.pageId) mapa.set(fonte.pageId, fonte);
  }
  return mapa;
}

/** A dona do lead — as três regras do cabeçalho (§2), nesta ordem. */
function donaDoLead(
  lead: LeadDoFormulario,
  fonteDaUrl: FonteDaPorta,
  donasPorPagina: Map<string, FonteDaPorta>,
): FonteDaPorta | null {
  const dona = lead.pageId ? donasPorPagina.get(lead.pageId) : undefined;
  if (dona) return dona;
  // Regra 2: a fonte do token só herda quando não reivindica página nenhuma —
  // é a configuração de uma página só, a de quem nunca preencheu a coluna.
  if (fonteDaUrl.pageId === null) return fonteDaUrl;
  return null;
}

/** Completa as respostas de um lead pela busca autenticada. */
async function completarRespostas(
  admin: ReturnType<typeof createAdminClient>,
  fonte: FonteDaPorta,
  lead: LeadDoFormulario,
  cache: Map<string, string | null>,
): Promise<ResultadoDaBusca> {
  if (!fonte.buscaLigada) return { ok: false, motivo: "busca_desligada" };
  if (!fonte.tokenCifrado) return { ok: false, motivo: "sem_token_da_pagina" };

  let token = cache.get(fonte.id);
  if (token === undefined) {
    token = await decryptWebhookSecret(admin, fonte.tokenCifrado);
    cache.set(fonte.id, token);
  }
  // Token que não decifra é `token_indecifravel` — "não dá para ler" tem o mesmo
  // desfecho de "não tem": nada entra, e o motivo diz qual dos dois foi.
  if (!token) return { ok: false, motivo: "token_indecifravel" };

  return buscarRespostasDoLead({ leadgenId: lead.leadgenId, token });
}
