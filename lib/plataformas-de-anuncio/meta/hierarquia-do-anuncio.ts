
import { logger } from "@/lib/logger";
import type { ResultadoDeLeitura } from "../types";
import { classificarErroGraph, montarUrl } from "./insights";

const TIME_LIMIT_MS = 20_000;


const FIELDS = "name,adset{id,name},campaign{id,name}";


interface AdRaw {
  name?: string;
  adset?: { id?: string; name?: string };
  campaign?: { id?: string; name?: string };
}

interface ErrorGraph {
  error?: { code?: number; message?: string };
}

/** A hierarquia, no vocabulário da casa. Campo ausente é `null`, nunca `""`. */
export interface HierarquiaDoAnuncio {
  adId: string;
  adName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

export async function lerHierarquiaDoAnuncio(
  token: string,
  adId: string,
): Promise<ResultadoDeLeitura<HierarquiaDoAnuncio>> {
  const url = montarUrl(encodeURIComponent(adId), { fields: FIELDS });

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      // O token vai no HEADER, nunca na query: mesma regra de `insights.ts` e do
      // anti-pattern 12 — token em URL vaza para log de proxy e breadcrumb.
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIME_LIMIT_MS),
    });
  } catch (error) {
    return {
      ok: false,
      falha: "transitorio",
      detalhe: error instanceof Error ? error.message : "network failure",
    };
  }

  const body = await response.text().catch(() => "");

  if (!response.ok) {
    let code: number | null = null;
    let message = body.slice(0, 400);
    try {
      const json = JSON.parse(body) as ErrorGraph;
      if (typeof json.error?.code === "number") code = json.error.code;
      if (json.error?.message) message = json.error.message;
    } catch {
      // Corpo não-JSON num erro é gateway/WAF no meio. Fica o texto cru.
    }
    const failure = classificarErroGraph(response.status, code);
    // O id do anúncio entra no log; o token, nunca — nem a `url`, que carrega o
    // id e nada mais, mas cujo hábito de registrar é o que vaza o token no dia …
    logger.warn("[ads.meta.hierarquia] leitura recusada", {
      ad_id: adId,
      status: response.status,
      codigo: code,
      falha: failure,
    });
    return { ok: false, falha: failure, detalhe: message };
  }

  let json: AdRaw;
  try {
    json = JSON.parse(body) as AdRaw;
  } catch {
    return { ok: false, falha: "transitorio", detalhe: "unreadable response from the platform" };
  }

  return {
    ok: true,
    dados: {
      adId,
      adName: text(json.name),
      adsetId: text(json.adset?.id),
      adsetName: text(json.adset?.name),
      campaignId: text(json.campaign?.id),
      campaignName: text(json.campaign?.name),
    },
  };
}
