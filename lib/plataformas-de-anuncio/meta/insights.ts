
import { logger } from "@/lib/logger";

import { baseDaGraphDeAnuncio } from "./graph-base";
import type {
  ContaDeAnuncio,
  FalhaDeLeitura,
  ResultadoDeLeitura,
} from "../types";

const TIME_LIMIT_MS = 20_000;


const MAXIMUM_OF_PAGES = 20;


const FIELDS_OF_INSIGHTS_BASE = [
  "campaign_id",
  "campaign_name",
  "spend",
  "impressions",
  "reach",
  "cpm",
  "ctr",
  "frequency",
  "cpc",
  "results",
  "cost_per_result",
  "video_play_actions",
  "video_thruplay_watched_actions",
];


const FIELDS_OF_CONNECT_RATE = ["actions", "inline_link_clicks"];

const FIELDS_OF_INSIGHTS = [...FIELDS_OF_INSIGHTS_BASE, ...FIELDS_OF_CONNECT_RATE].join(",");


const FIELDS_OF_INSIGHTS_WITHOUT_CONNECT_RATE = FIELDS_OF_INSIGHTS_BASE.join(",");


const FIELDS_OF_CAMPAIGN = [
  "id",
  "name",
  "status",
  "effective_status",
  "objective",
  "created_time",
  "start_time",
].join(",");




export interface MetricaIndicada {
  indicator?: string;

  values?: { value?: string }[];
}


export interface AcaoDaPlataforma {
  action_type?: string;
  value?: string;
}


export type AcaoDeVideo = AcaoDaPlataforma;

export interface LinhaDeInsightCrua {
  campaign_id?: string;
  campaign_name?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  cpm?: string;
  ctr?: string;
  frequency?: string;
  cpc?: string;
  results?: MetricaIndicada[];
  cost_per_result?: MetricaIndicada[];
  video_play_actions?: AcaoDaPlataforma[];
  video_thruplay_watched_actions?: AcaoDaPlataforma[];

  actions?: AcaoDaPlataforma[];

  inline_link_clicks?: string;
}

export interface CampanhaCrua {
  id?: string;
  name?: string;
  status?: string;
  effective_status?: string;
  objective?: string;

  created_time?: string;

  start_time?: string;
}

interface ResponsePaginated<T> {
  data?: T[];
  paging?: { next?: string };
}

interface ErrorGraph {
  error?: {
    code?: number;
    error_subcode?: number;
    message?: string;
    type?: string;
  };
}



/**
 * Códigos de token. 190 é o genérico ("Invalid OAuth access token"); 102 é
 * sessão inválida; 463 é token expirado; 467 é token revogado.
 */
const CODES_OF_TOKEN = new Set([102, 190, 463, 467]);

/**
 * Códigos de permissão. 10 e 200 são "permissão negada"; 272 é conta fora do
 * alcance do token; 294 é falta de permissão de gestão.
 */
const CODES_OF_PERMISSION = new Set([10, 200, 272, 294]);

/**
 * Cota. 4 e 17 são limite de app/usuário, 32 é limite de página, 613 é
 * `Calls to this api have exceeded the rate limit`, e a família 80000-80004 é o …
 */
const CODES_OF_QUOTA = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004]);

export function classificarErroGraph(
  status: number,
  code: number | null,
): FalhaDeLeitura {
  if (code !== null) {
    if (CODES_OF_TOKEN.has(code)) return "token_invalido";
    if (CODES_OF_PERMISSION.has(code)) return "permissao_insuficiente";
    if (CODES_OF_QUOTA.has(code)) return "limite_de_chamadas";

    if (code === 100) return "campo_invalido";
  }

  if (status >= 500) return "transitorio";
  // 4xx que não casou com nada acima: tratado como token, que é a causa mais

  return status === 401 || status === 403 ? "token_invalido" : "transitorio";
}




async function searchPaginated<T>(
  urlInitial: string,
  token: string,
  context: string,
): Promise<ResultadoDeLeitura<T[]>> {
  const accumulated: T[] = [];
  let url: string | null = urlInitial;
  let page = 0;

  while (url && page < MAXIMUM_OF_PAGES) {
    page += 1;

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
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

    const text = await response.text().catch(() => "");

    if (!response.ok) {
      let code: number | null = null;
      let message = text.slice(0, 400);
      try {
        const json = JSON.parse(text) as ErrorGraph;
        if (typeof json.error?.code === "number") code = json.error.code;
        if (json.error?.message) message = json.error.message;
      } catch {
        // Corpo não-JSON num erro é gateway/WAF no meio. Fica o texto cru.
      }
      const failure = classificarErroGraph(response.status, code);
      // A mensagem da plataforma entra no log; o token, nunca — nem o `url`,

      logger.warn("[ads.meta.insights] leitura recusada", {
        contexto: context,
        status: response.status,
        codigo: code,
        falha: failure,
      });
      return { ok: false, falha: failure, detalhe: message };
    }

    let json: ResponsePaginated<T>;
    try {
      json = JSON.parse(text) as ResponsePaginated<T>;
    } catch {
      return { ok: false, falha: "transitorio", detalhe: "unreadable response from the platform" };
    }

    accumulated.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
  }

  return { ok: true, dados: accumulated };
}


export function montarUrl(path: string, parameters: Record<string, string>): string {
  const url = new URL(`${baseDaGraphDeAnuncio()}/${path}`);
  for (const [key, value] of Object.entries(parameters)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

/** As contas de anúncio que o token alcança. */
export async function listarContas(
  token: string,
): Promise<ResultadoDeLeitura<ContaDeAnuncio[]>> {
  const url = montarUrl("me/adaccounts", {
    fields: "account_id,name,currency,account_status",
    limit: "200",
  });

  interface AccountRaw {
    account_id?: string;
    name?: string;
    currency?: string;
    account_status?: number;
  }

  const result = await searchPaginated<AccountRaw>(url, token, "adaccounts");
  if (!result.ok) return result;

  const accounts = result.dados
    .filter((c): c is AccountRaw & { account_id: string } => Boolean(c.account_id))
    .map((c) => ({
      id: `act_${c.account_id}`,
      nome: c.name ?? c.account_id,
      moeda: c.currency ?? "BRL",
      status: typeof c.account_status === "number" ? c.account_status : 0,
    }));

  return { ok: true, dados: accounts };
}


export async function lerCampanhas(
  token: string,
  accountId: string,
): Promise<ResultadoDeLeitura<CampanhaCrua[]>> {
  const url = montarUrl(`${encodeURIComponent(accountId)}/campaigns`, {
    fields: FIELDS_OF_CAMPAIGN,
    limit: "500",
  });
  return searchPaginated<CampanhaCrua>(url, token, "campaigns");
}


export const AVISO_DO_CONNECT_RATE_AUSENTE =
  "The platform didn't return the Connect rate metrics in this reading: the column was left without a number (empty isn't zero) and the rest of the table is complete.";


export async function lerInsights(
  token: string,
  accountId: string,
  from: string,
  until: string,
): Promise<ResultadoDeLeitura<LinhaDeInsightCrua[]>> {
  const path = `${encodeURIComponent(accountId)}/insights`;
  const parameters = {
    level: "campaign",
    time_range: JSON.stringify({ since: from, until: until }),
    limit: "500",
  };

  const reading = await searchPaginated<LinhaDeInsightCrua>(
    montarUrl(path, { ...parameters, fields: FIELDS_OF_INSIGHTS }),
    token,
    "insights",
  );

  if (reading.ok || reading.falha !== "campo_invalido") return reading;



  logger.warn("[ads.meta.insights] campo inválido: repetindo sem os campos do Connect rate", {
    contexto: "insights",
    causa: reading.falha,
    detalhe: reading.detalhe,
  });

  const repeated = await searchPaginated<LinhaDeInsightCrua>(
    montarUrl(path, { ...parameters, fields: FIELDS_OF_INSIGHTS_WITHOUT_CONNECT_RATE }),
    token,
    "insights",
  );


  if (!repeated.ok) return repeated;
  return { ...repeated, aviso: AVISO_DO_CONNECT_RATE_AUSENTE };
}
