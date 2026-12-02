/** Chamadas à API do Google Ads que NÃO são envio de conversão (0436): */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

import { configuracaoDoGoogleAds } from "./config";
import { renovarToken } from "./token";
import { VERSAO_DA_API_DO_GOOGLE_ADS } from "./versao-da-api";

const BASE = "https://googleads.googleapis.com";
const DEADLINE_MS = 15_000;

export type FalhaDaApiGoogle =
  | "sem_developer_token"
  | "sem_conexao"
  | "cifra_indisponivel"
  | "reconectar"
  | "sem_permissao"
  | "recusado"
  | "transitorio";

export type RespostaDaApiGoogle<T> =
  { ok: true; dados: T } | { ok: false; falha: FalhaDaApiGoogle; detalhe: string };

export interface ConexaoGoogleParaApi {
  refreshToken: string;
  customerId: string;
  loginCustomerId: string | null;
}

const onlyDigits = (v: string) => v.replace(/\D/g, "");

/** Lê a autorização e a conta da organização. Nunca devolve o token para o browser. */
export async function lerConexaoGoogleParaApi(
  admin: SupabaseClient,
  organizationId: string,
): Promise<RespostaDaApiGoogle<ConexaoGoogleParaApi>> {
  const { data, error } = await admin
    .from("ad_platform_connections")
    .select("google_refresh_token_encrypted, google_customer_id, google_login_customer_id")
    .eq("organization_id", organizationId)
    .eq("platform", "google_ads")
    .maybeSingle();
  if (error) return { ok: false, falha: "transitorio", detalhe: "Reading the connection failed." };
  const row = data as {
    google_refresh_token_encrypted: string | null;
    google_customer_id: string | null;
    google_login_customer_id: string | null;
  } | null;
  if (!row?.google_refresh_token_encrypted || !row.google_customer_id)
    return {
      ok: false,
      falha: "sem_conexao",
      detalhe: "Connect Google and provide the ad account first.",
    };
  const refreshToken = await decryptWebhookSecret(admin, row.google_refresh_token_encrypted);
  if (!refreshToken)
    return {
      ok: false,
      falha: "cifra_indisponivel",
      detalhe: "The installation is missing the master encryption key.",
    };
  return {
    ok: true,
    dados: {
      refreshToken,
      customerId: onlyDigits(row.google_customer_id),
      loginCustomerId: row.google_login_customer_id
        ? onlyDigits(row.google_login_customer_id)
        : null,
    },
  };
}

const errorOfGoogle = z.object({
  error: z
    .object({
      code: z.number().optional(),
      status: z.string().optional(),
      message: z.string().optional(),
      details: z.array(z.unknown()).optional(),
    })
    .passthrough(),
});

/** Traduz a recusa do Google no que a pessoa precisa fazer. */
export function classificarRecusa(
  status: number,
  body: unknown,
): { falha: FalhaDaApiGoogle; detalhe: string } {
  const read = errorOfGoogle.safeParse(body);
  const message = read.success ? (read.data.error.message ?? "") : "";
  const raw = JSON.stringify(body ?? "");
  if (status === 429 || status >= 500)
    return {
      falha: "transitorio",
      detalhe: `Google unavailable right now (HTTP ${status}). Try again.`,
    };
  if (/SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(raw))
    return {
      falha: "reconectar",
      detalhe:
        "The Google authorization doesn't include Google Ads. Click Reconnect and authorize again.",
    };
  if (/DEVELOPER_TOKEN_NOT_APPROVED|DEVELOPER_TOKEN_PROHIBITED/.test(raw))
    return {
      falha: "sem_developer_token",
      detalhe:
        "This installation's developer token hasn't been approved by Google for real accounts yet.",
    };
  if (status === 401 || status === 403 || /USER_PERMISSION_DENIED|CUSTOMER_NOT_ENABLED/.test(raw))
    return {
      falha: "sem_permissao",
      detalhe:
        "Google refused access to this account. Check the Customer ID, the manager account (MCC) and whether the authorized account has access to it.",
    };
  return {
    falha: "recusado",
    detalhe: message.slice(0, 300) || `Google recusou (HTTP ${status}).`,
  };
}

async function call(
  connection: ConexaoGoogleParaApi,
  path: string,
  body: unknown,
): Promise<RespostaDaApiGoogle<unknown>> {
  const app = configuracaoDoGoogleAds("google_ads");
  if (!app)
    return {
      ok: false,
      falha: "sem_developer_token",
      detalhe:
        "This installation doesn't have GOOGLE_ADS_DEVELOPER_TOKEN. Without it, the action ID can only be entered by hand.",
    };
  const token = await renovarToken(app, connection.refreshToken, { agora: new Date() });
  if (!token.ok)
    return {
      ok: false,
      falha: token.motivo === "resposta_invalida" ? "transitorio" : "reconectar",
      detalhe: "Couldn't renew the Google authorization. Try again or reconnect.",
    };
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${token.token.access_token}`,
    "developer-token": app.developerToken,
  };
  if (connection.loginCustomerId) headers["login-customer-id"] = connection.loginCustomerId;
  let response: Response;
  try {
    response = await fetch(
      `${BASE}/${VERSAO_DA_API_DO_GOOGLE_ADS}/customers/${connection.customerId}/${path}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(DEADLINE_MS),
        cache: "no-store",
      },
    );
  } catch {
    return { ok: false, falha: "transitorio", detalhe: "No response from Google. Try again." };
  }
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const refusal = classificarRecusa(response.status, json);
    logger.warn("[google-ads.api] chamada recusada", {
      caminho: path.split(":")[0],
      status: response.status,
      falha: refusal.falha,
    });
    return { ok: false, ...refusal };
  }
  return { ok: true, dados: json };
}

// ── Ações de conversão ──────────────────────────────────────────────────────

export interface AcaoDeConversao {
  id: string;
  nome: string;
  categoria: string;
  tipo: string;
  status: string;
  primaria: boolean;
}

const rowOfAction = z.object({
  conversionAction: z
    .object({
      id: z.union([z.string(), z.number()]).transform(String),
      name: z.string().default(""),
      category: z.string().default("DEFAULT"),
      type: z.string().default(""),
      status: z.string().default(""),
      primaryForGoal: z.boolean().optional(),
    })
    .passthrough(),
});

/** Só as ações que aceitam importação offline de cliques (`UPLOAD_CLICKS`). */
export async function listarAcoesDeConversao(
  connection: ConexaoGoogleParaApi,
): Promise<RespostaDaApiGoogle<AcaoDeConversao[]>> {
  const response = await call(connection, "googleAds:search", {
    query:
      "SELECT conversion_action.id, conversion_action.name, conversion_action.category, conversion_action.type, conversion_action.status, conversion_action.primary_for_goal FROM conversion_action WHERE conversion_action.type = 'UPLOAD_CLICKS' AND conversion_action.status != 'REMOVED' ORDER BY conversion_action.name",
  });
  if (!response.ok) return response;
  const results = z
    .object({ results: z.array(z.unknown()).optional() })
    .safeParse(response.dados);
  const actions = (results.success ? (results.data.results ?? []) : []).flatMap((r) => {
    const l = rowOfAction.safeParse(r);
    if (!l.success) return [];
    const a = l.data.conversionAction;
    return [
      {
        id: a.id,
        nome: a.name,
        categoria: a.category,
        tipo: a.type,
        status: a.status,
        primaria: a.primaryForGoal ?? false,
      },
    ];
  });
  return { ok: true, dados: actions };
}

/** Sufixo curto contra colisão de nome com ações que já existem na conta. */
export function sufixoDaAcao(random: () => number = Math.random): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += alphabet[Math.floor(random() * alphabet.length)];
  return s;
}

export async function criarAcaoDeConversao(
  connection: ConexaoGoogleParaApi,
  request: { nome: string; categoria: string; incluirEmConversoes: boolean; sufixo?: string },
): Promise<RespostaDaApiGoogle<{ id: string; nome: string }>> {
  const name = `${request.nome.trim().slice(0, 80)} #${request.sufixo ?? sufixoDaAcao()}`;
  const response = await call(connection, "conversionActions:mutate", {
    operations: [
      {
        create: {
          name: name,
          type: "UPLOAD_CLICKS",
          category: request.categoria,
          status: "ENABLED",
          primaryForGoal: request.incluirEmConversoes,
          countingType: "ONE_PER_CLICK",
          valueSettings: { alwaysUseDefaultValue: false, defaultValue: 0 },
        },
      },
    ],
  });
  if (!response.ok) return response;
  const readLocal = z
    .object({ results: z.array(z.object({ resourceName: z.string() })).min(1) })
    .safeParse(response.dados);
  const id = readLocal.success
    ? /conversionActions\/(\d+)$/.exec(readLocal.data.results[0]!.resourceName)?.[1]
    : null;
  if (!id)
    return {
      ok: false,
      falha: "transitorio",
      detalhe: "Google didn't return the ID of the created action.",
    };
  return { ok: true, dados: { id, nome: name } };
}

// ── Métricas de campanha ────────────────────────────────────────────────────

export interface CampanhaGoogle {
  id: string;
  nome: string;
  status: string;
  impressoes: number;
  cliques: number;
  custo: number;
  conversoes: number;
}

const rowOfCampaign = z.object({
  campaign: z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    name: z.string().default(""),
    status: z.string().default(""),
  }),
  metrics: z
    .object({
      impressions: z.union([z.string(), z.number()]).optional(),
      clicks: z.union([z.string(), z.number()]).optional(),
      costMicros: z.union([z.string(), z.number()]).optional(),
      conversions: z.union([z.string(), z.number()]).optional(),
    })
    .default({}),
});

const number = (v: string | number | undefined) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Datas em YYYY-MM-DD, no fuso da conta de anúncios (é como o Google agrega). */
export async function lerCampanhas(
  connection: ConexaoGoogleParaApi,
  period: { de: string; ate: string },
): Promise<RespostaDaApiGoogle<CampanhaGoogle[]>> {
  const data = /^\d{4}-\d{2}-\d{2}$/;
  if (!data.test(period.de) || !data.test(period.ate))
    return { ok: false, falha: "recusado", detalhe: "Invalid period." };
  const response = await call(connection, "googleAds:search", {
    query: `SELECT campaign.id, campaign.name, campaign.status, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${period.de}' AND '${period.ate}' AND campaign.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT 200`,
  });
  if (!response.ok) return response;
  const results = z
    .object({ results: z.array(z.unknown()).optional() })
    .safeParse(response.dados);
  const campaigns = (results.success ? (results.data.results ?? []) : []).flatMap((r) => {
    const l = rowOfCampaign.safeParse(r);
    if (!l.success) return [];
    return [
      {
        id: l.data.campaign.id,
        nome: l.data.campaign.name,
        status: l.data.campaign.status,
        impressoes: number(l.data.metrics.impressions),
        cliques: number(l.data.metrics.clicks),
        custo: number(l.data.metrics.costMicros) / 1_000_000,
        conversoes: number(l.data.metrics.conversions),
      },
    ];
  });
  return { ok: true, dados: campaigns };
}

// ── Recursos de mensagem (WhatsApp) ─────────────────────────────────────────

export interface RecursoDeMensagem {
  id: string;
  nome: string;
  mensagemInicial: string;
  telefone: string | null;
}

const rowOfResource = z.object({
  asset: z
    .object({
      id: z.union([z.string(), z.number()]).transform(String),
      name: z.string().optional(),
      businessMessageAsset: z
        .object({
          starterMessage: z.string().optional(),
          whatsappInfo: z
            .object({ countryCode: z.string().optional(), phoneNumber: z.string().optional() })
            .optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough(),
});

/**
 * Os recursos de mensagem para WhatsApp da conta (`BUSINESS_MESSAGE`). O Google
 * restringe este recurso por lista de permissão na API:
 */
export async function listarRecursosDeMensagem(
  connection: ConexaoGoogleParaApi,
): Promise<RespostaDaApiGoogle<RecursoDeMensagem[]>> {
  const response = await call(connection, "googleAds:search", {
    query:
      "SELECT asset.id, asset.name, asset.business_message_asset.starter_message, asset.business_message_asset.whatsapp_info.country_code, asset.business_message_asset.whatsapp_info.phone_number FROM asset WHERE asset.type = 'BUSINESS_MESSAGE'",
  });
  if (!response.ok) return response;
  const results = z
    .object({ results: z.array(z.unknown()).optional() })
    .safeParse(response.dados);
  const resources = (results.success ? (results.data.results ?? []) : []).flatMap((r) => {
    const l = rowOfResource.safeParse(r);
    const msg = l.success ? l.data.asset.businessMessageAsset?.starterMessage?.trim() : "";
    if (!l.success || !msg) return [];
    const w = l.data.asset.businessMessageAsset?.whatsappInfo;
    return [
      {
        id: l.data.asset.id,
        nome: l.data.asset.name ?? msg.slice(0, 40),
        mensagemInicial: msg,
        telefone: w?.phoneNumber ? `${w.countryCode ?? ""}${w.phoneNumber}` : null,
      },
    ];
  });
  return { ok: true, dados: resources };
}
