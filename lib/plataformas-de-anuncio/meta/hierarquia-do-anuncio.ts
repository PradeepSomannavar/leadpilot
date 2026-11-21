/** O NOME do anúncio, do conjunto e da campanha — a partir do id do anúncio. */
import { logger } from "@/lib/logger";
import type { ResultadoDeLeitura } from "../types";
import { classificarErroGraph, montarUrl } from "./insights";

const TEMPO_LIMITE_MS = 20_000;

/** Os três nomes, e nada mais. */
const CAMPOS = "name,adset{id,name},campaign{id,name}";

/** A forma do objeto de anúncio no fio — só o pedaço que se pediu. */
interface AnuncioCru {
  name?: string;
  adset?: { id?: string; name?: string };
  campaign?: { id?: string; name?: string };
}

interface ErroGraph {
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

const texto = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

export async function lerHierarquiaDoAnuncio(
  token: string,
  adId: string,
): Promise<ResultadoDeLeitura<HierarquiaDoAnuncio>> {
  const url = montarUrl(encodeURIComponent(adId), { fields: CAMPOS });

  let resposta: Response;
  try {
    resposta = await fetch(url, {
      method: "GET",
      // O token vai no HEADER, nunca na query: mesma regra de `insights.ts` e do
      // anti-pattern 12 — token em URL vaza para log de proxy e breadcrumb.
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch (erro) {
    return {
      ok: false,
      falha: "transitorio",
      detalhe: erro instanceof Error ? erro.message : "network failure",
    };
  }

  const corpo = await resposta.text().catch(() => "");

  if (!resposta.ok) {
    let codigo: number | null = null;
    let mensagem = corpo.slice(0, 400);
    try {
      const json = JSON.parse(corpo) as ErroGraph;
      if (typeof json.error?.code === "number") codigo = json.error.code;
      if (json.error?.message) mensagem = json.error.message;
    } catch {
      // Corpo não-JSON num erro é gateway/WAF no meio. Fica o texto cru.
    }
    const falha = classificarErroGraph(resposta.status, codigo);
    // O id do anúncio entra no log; o token, nunca — nem a `url`, que carrega o
    // id e nada mais, mas cujo hábito de registrar é o que vaza o token no dia …
    logger.warn("[ads.meta.hierarquia] leitura recusada", {
      ad_id: adId,
      status: resposta.status,
      codigo,
      falha,
    });
    return { ok: false, falha, detalhe: mensagem };
  }

  let json: AnuncioCru;
  try {
    json = JSON.parse(corpo) as AnuncioCru;
  } catch {
    return { ok: false, falha: "transitorio", detalhe: "unreadable response from the platform" };
  }

  return {
    ok: true,
    dados: {
      adId,
      adName: texto(json.name),
      adsetId: texto(json.adset?.id),
      adsetName: texto(json.adset?.name),
      campaignId: texto(json.campaign?.id),
      campaignName: texto(json.campaign?.name),
    },
  };
}
