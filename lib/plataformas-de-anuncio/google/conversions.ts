/** O transporte de conversões do Google Ads. */
import { z } from "zod";
import { identificadorParaUpload } from "./identificadores";
import { enviarDataManager, consultarDataManager } from "./data-manager";
import { logger } from "@/lib/logger";
import { configuracaoDoGoogleAds } from "./config";
import { renovarToken } from "./token";
import { telefoneCriptografado } from "./telefone";
import { VERSAO_DA_API_DO_GOOGLE_ADS } from "./versao-da-api";
import type {
  ConversaoOffline,
  CredencialDeConversao,
  ResultadoDeEnvio,
  TransporteDeConversao,
} from "../types";

const ENDERECO_BASE = "https://googleads.googleapis.com";

const TEMPO_LIMITE_MS = 10_000;

/** Só dígitos — a tela pode receber com hífen (é como o Google Ads exibe), a API não aceita. */
function soDigitos(v: string): string {
  return v.replace(/\D/g, "");
}

/**
 * `yyyy-MM-dd HH:mm:ss+00:00` — o formato exato que a API exige, em UTC.
 * `Date` já guarda o instante absoluto; só falta escrever no formato certo.
 */
function formatarDataDeConversao(quando: Date): string {
  const p = (n: number, tam = 2) => String(n).padStart(tam, "0");
  return (
    `${quando.getUTCFullYear()}-${p(quando.getUTCMonth() + 1)}-${p(quando.getUTCDate())} ` +
    `${p(quando.getUTCHours())}:${p(quando.getUTCMinutes())}:${p(quando.getUTCSeconds())}+00:00`
  );
}

interface ErroDoGoogle {
  code?: number;
  status?: string;
  message?: string;
}

function lerErro(bruto: unknown): ErroDoGoogle {
  if (typeof bruto !== "object" || bruto === null) return {};
  const r = bruto as Record<string, unknown>;
  const erro = r.error;
  if (typeof erro !== "object" || erro === null) return {};
  const e = erro as Record<string, unknown>;
  return {
    code: typeof e.code === "number" ? e.code : undefined,
    status: typeof e.status === "string" ? e.status : undefined,
    message: typeof e.message === "string" ? e.message : undefined,
  };
}

/**
 * O corpo do erro, lido como o Google o manda — ou um motivo que alguém
 * consegue ler quando ele NÃO vem em JSON.
 */
function lerCorpoDeErro(status: number, texto: string): ErroDoGoogle {
  try {
    return lerErro(JSON.parse(texto));
  } catch {
    const pista =
      status === 404
        ? ` — address not found; API version ${VERSAO_DA_API_DO_GOOGLE_ADS} may have been deactivated by Google`
        : "";
    return { message: `Google responded HTTP ${status} without the expected error format${pista}` };
  }
}

/**
 * `RESOURCE_EXHAUSTED` (cota) e `UNAVAILABLE` (instabilidade do lado do
 * Google) se resolvem sozinhos — o mesmo raciocínio do 613 da Meta.
 */
function classificaErro(status: number, corpo: ErroDoGoogle): ResultadoDeEnvio {
  if (status >= 500) {
    return { tipo: "transitorio", detalhe: `${status}: ${corpo.message ?? "server error"}` };
  }
  if (corpo.status === "RESOURCE_EXHAUSTED" || corpo.status === "UNAVAILABLE" || status === 429) {
    return { tipo: "transitorio", detalhe: `${corpo.status ?? status}: ${corpo.message ?? ""}` };
  }
  return { tipo: "permanente", detalhe: corpo.message ?? `HTTP ${status} without a readable body` };
}

const respostaUpload = z.object({
  partialFailureError: z
    .object({
      code: z.number().optional(),
      details: z
        .array(
          z
            .object({
              errors: z.array(z.object({ errorCode: z.record(z.string(), z.string()) })).optional(),
            })
            .passthrough(),
        )
        .optional(),
    })
    .optional(),
  results: z.array(z.object({ conversionAction: z.string().min(1).optional() })).optional(),
});

export function lerResultadoDoUpload(bruto: unknown): ResultadoDeEnvio {
  const lida = respostaUpload.safeParse(bruto);
  if (!lida.success)
    return {
      tipo: "transitorio",
      detalhe: "Google returned an invalid response; sending not confirmed.",
    };
  const erro = lida.data.partialFailureError;
  if (erro && (erro.code || erro.details?.length)) {
    const codigos =
      erro.details?.flatMap((d) => d.errors ?? []).flatMap((e) => Object.values(e.errorCode)) ?? [];
    const transitorio = codigos.some((c) =>
      [
        "INTERNAL_ERROR",
        "RESOURCE_EXHAUSTED",
        "RESOURCE_TEMPORARILY_EXHAUSTED",
        "UNAVAILABLE",
      ].includes(c),
    );
    const motivo = codigos
      .filter((c) => /^[A-Z_]+$/.test(c))
      .join(", ")
      .slice(0, 300);
    return {
      tipo: transitorio ? "transitorio" : "permanente",
      detalhe: `Google rejected the conversion: ${motivo || "see the account's diagnostics"}.`,
    };
  }
  if (lida.data.results?.length !== 1 || !lida.data.results[0]?.conversionAction)
    return { tipo: "transitorio", detalhe: "Google didn't confirm the conversion's result." };
  return { tipo: "ok" };
}

async function enviar(
  credencial: CredencialDeConversao,
  conversao: ConversaoOffline,
): Promise<ResultadoDeEnvio> {
  if (credencial.google?.api === "data_manager") return enviarDataManager(credencial, conversao);
  const google = credencial.google;
  if (!google) {
    // Inalcançável em uso normal: `credenciais.ts` só monta este campo para
    // `google_ads`, e o registry só chama este transporte para essa …
    return { tipo: "permanente", detalhe: "credential without Google Ads data" };
  }

  const app = configuracaoDoGoogleAds();
  if (!app) {
    return {
      tipo: "permanente",
      detalhe: "installation without GOOGLE_ADS_OAUTH_CLIENT_ID/SECRET or GOOGLE_ADS_DEVELOPER_TOKEN",
    };
  }

  const renovacao = await renovarToken(app, google.refreshToken, { agora: new Date() });
  if (!renovacao.ok) {
    // `invalid_grant` é o refresh token revogado — a organização precisa
    // reconectar pela tela.
    return { tipo: "permanente", detalhe: `token renewal failed: ${renovacao.detalhe}` };
  }

  const customerId = soDigitos(google.customerId);
  // Opt-in da organização (0436): o telefone vai criptografado, nunca em claro.
  const telefone = google.enviarTelefone ? telefoneCriptografado(conversao.telefone) : null;
  const corpo = {
    conversions: [
      {
        ...(conversao.identificadoresGoogle || conversao.cliqueDeOrigem
          ? identificadorParaUpload(
              conversao.identificadoresGoogle ?? { gclid: conversao.cliqueDeOrigem },
            )
          : {}),
        ...(telefone ? { userIdentifiers: [{ hashedPhoneNumber: telefone }] } : {}),
        conversionAction: `customers/${customerId}/conversionActions/${google.conversionActionId}`,
        conversionDateTime: formatarDataDeConversao(conversao.ocorridoEm),
        ...(conversao.valorCentavos !== null
          ? {
              conversionValue: conversao.valorCentavos / 100,
              currencyCode: conversao.moeda.toUpperCase(),
            }
          : {}),
        // Dedup do lado do Google — mesmo papel do `event_id` da Meta.
        orderId: conversao.eventoId,
      },
    ],
    partialFailure: true,
  };

  const url = `${ENDERECO_BASE}/${VERSAO_DA_API_DO_GOOGLE_ADS}/customers/${customerId}:uploadClickConversions`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${renovacao.token.access_token}`,
    "developer-token": app.developerToken,
  };
  if (google.loginCustomerId) headers["login-customer-id"] = soDigitos(google.loginCustomerId);

  let resposta: Response;
  try {
    resposta = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch (erro) {
    return {
      tipo: "transitorio",
      detalhe: erro instanceof Error ? erro.message : "network failure",
    };
  }

  if (resposta.ok) {
    return lerResultadoDoUpload(await resposta.json().catch(() => null));
  }

  const texto = await resposta.text().catch(() => "");
  const corpoErro = lerCorpoDeErro(resposta.status, texto);

  logger.warn("[conversoes.google] envio recusado", {
    status: resposta.status,
    googleStatus: corpoErro.status,
    leadId: conversao.leadId,
  });

  return classificaErro(resposta.status, corpoErro);
}

export const transporteGoogle: TransporteDeConversao = {
  plataforma: "google_ads",
  enviar,
  consultar: consultarDataManager,
};

/** Exportados para o teste vigiar as regras sem falar com a rede. */
export const INTERNOS = {
  formatarDataDeConversao,
  classificaErro,
  lerCorpoDeErro,
  soDigitos,
} as const;
