/** A LEITURA de métricas da plataforma de anúncios da Meta. */
import { logger } from "@/lib/logger";

import { baseDaGraphDeAnuncio } from "./graph-base";
import type {
  ContaDeAnuncio,
  FalhaDeLeitura,
  ResultadoDeLeitura,
} from "../types";

const TEMPO_LIMITE_MS = 20_000;

/** Teto de páginas por leitura. */
const MAXIMO_DE_PAGINAS = 20;

/** Os campos de insight, no nível de campanha — os de sempre. */
const CAMPOS_DE_INSIGHTS_BASE = [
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

/**
 * Os dois nomes que o Connect rate (issue #920) acrescentou — e de onde cada
 * número vem, porque a conta não é óbvia olhando a lista:
 */
const CAMPOS_DO_CONNECT_RATE = ["actions", "inline_link_clicks"];

const CAMPOS_DE_INSIGHTS = [...CAMPOS_DE_INSIGHTS_BASE, ...CAMPOS_DO_CONNECT_RATE].join(",");

/** O pedido de socorro: a MESMA leitura, sem os dois nomes novos. */
const CAMPOS_DE_INSIGHTS_SEM_CONNECT_RATE = CAMPOS_DE_INSIGHTS_BASE.join(",");

/** Os campos do cadastro da campanha. */
const CAMPOS_DE_CAMPANHA = [
  "id",
  "name",
  "status",
  "effective_status",
  "objective",
  "created_time",
  "start_time",
].join(",");

// O formato do fio — tipos do que a plataforma devolve

/** Métrica que vem como lista rotulada (`results`, `cost_per_result`). */
export interface MetricaIndicada {
  indicator?: string;
  /** AUSENTE quando a campanha não veiculou. Ver achado 5. */
  values?: { value?: string }[];
}

/** Métrica que vem como lista por action_type (`video_play_actions`, `actions`). */
export interface AcaoDaPlataforma {
  action_type?: string;
  value?: string;
}

/** Nome antigo, de quando só as métricas de vídeo usavam esta forma. */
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
  /** Lista de ações por `action_type` — é de onde sai `landing_page_view`. */
  actions?: AcaoDaPlataforma[];
  /** Cliques no link, como string. Ausente quando a campanha não recebeu clique. */
  inline_link_clicks?: string;
}

export interface CampanhaCrua {
  id?: string;
  name?: string;
  status?: string;
  effective_status?: string;
  objective?: string;
  /**
   * Quando a campanha foi criada, no formato da plataforma
   * (`2026-08-14T09:31:10+0000`).
   */
  created_time?: string;
  /**
   * Quando a campanha começou a veicular. Desempata `created_time` igual, que
   * acontece de verdade quando duas campanhas nascem do mesmo rascunho.
   */
  start_time?: string;
}

interface RespostaPaginada<T> {
  data?: T[];
  paging?: { next?: string };
}

interface ErroGraph {
  error?: {
    code?: number;
    error_subcode?: number;
    message?: string;
    type?: string;
  };
}

// Classificação de erro

/**
 * Códigos de token. 190 é o genérico ("Invalid OAuth access token"); 102 é
 * sessão inválida; 463 é token expirado; 467 é token revogado.
 */
const CODIGOS_DE_TOKEN = new Set([102, 190, 463, 467]);

/**
 * Códigos de permissão. 10 e 200 são "permissão negada"; 272 é conta fora do
 * alcance do token; 294 é falta de permissão de gestão.
 */
const CODIGOS_DE_PERMISSAO = new Set([10, 200, 272, 294]);

/**
 * Cota. 4 e 17 são limite de app/usuário, 32 é limite de página, 613 é
 * `Calls to this api have exceeded the rate limit`, e a família 80000-80004 é o …
 */
const CODIGOS_DE_COTA = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004]);

export function classificarErroGraph(
  status: number,
  codigo: number | null,
): FalhaDeLeitura {
  if (codigo !== null) {
    if (CODIGOS_DE_TOKEN.has(codigo)) return "token_invalido";
    if (CODIGOS_DE_PERMISSAO.has(codigo)) return "permissao_insuficiente";
    if (CODIGOS_DE_COTA.has(codigo)) return "limite_de_chamadas";
    // 100 = campo/parâmetro inválido. NÃO é problema de quem opera:
    if (codigo === 100) return "campo_invalido";
  }
  // 5xx sem código conhecido é instabilidade do outro lado.
  if (status >= 500) return "transitorio";
  // 4xx que não casou com nada acima: tratado como token, que é a causa mais
  // provável e a única com ação clara para quem lê a tela.
  return status === 401 || status === 403 ? "token_invalido" : "transitorio";
}

// O transporte

/** GET numa URL da Graph, seguindo `paging.next` até o fim. */
async function buscarPaginado<T>(
  urlInicial: string,
  token: string,
  contexto: string,
): Promise<ResultadoDeLeitura<T[]>> {
  const acumulado: T[] = [];
  let url: string | null = urlInicial;
  let pagina = 0;

  while (url && pagina < MAXIMO_DE_PAGINAS) {
    pagina += 1;

    let resposta: Response;
    try {
      resposta = await fetch(url, {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
        // Sob demanda de verdade: a tela promete "Atualizar" e um cache aqui
        // devolveria número velho com cara de novo.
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

    const texto = await resposta.text().catch(() => "");

    if (!resposta.ok) {
      let codigo: number | null = null;
      let mensagem = texto.slice(0, 400);
      try {
        const json = JSON.parse(texto) as ErroGraph;
        if (typeof json.error?.code === "number") codigo = json.error.code;
        if (json.error?.message) mensagem = json.error.message;
      } catch {
        // Corpo não-JSON num erro é gateway/WAF no meio. Fica o texto cru.
      }
      const falha = classificarErroGraph(resposta.status, codigo);
      // A mensagem da plataforma entra no log; o token, nunca — nem o `url`,
      // que a partir da segunda página o carrega na query.
      logger.warn("[ads.meta.insights] leitura recusada", {
        contexto,
        status: resposta.status,
        codigo,
        falha,
      });
      return { ok: false, falha, detalhe: mensagem };
    }

    let json: RespostaPaginada<T>;
    try {
      json = JSON.parse(texto) as RespostaPaginada<T>;
    } catch {
      return { ok: false, falha: "transitorio", detalhe: "unreadable response from the platform" };
    }

    acumulado.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
  }

  return { ok: true, dados: acumulado };
}

/**
 * Exportada, e não copiada: o endereço da Graph e a versão da API existem UMA
 * vez neste eixo.
 */
export function montarUrl(caminho: string, parametros: Record<string, string>): string {
  const url = new URL(`${baseDaGraphDeAnuncio()}/${caminho}`);
  for (const [chave, valor] of Object.entries(parametros)) {
    url.searchParams.set(chave, valor);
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

  interface ContaCrua {
    account_id?: string;
    name?: string;
    currency?: string;
    account_status?: number;
  }

  const resultado = await buscarPaginado<ContaCrua>(url, token, "adaccounts");
  if (!resultado.ok) return resultado;

  const contas = resultado.dados
    .filter((c): c is ContaCrua & { account_id: string } => Boolean(c.account_id))
    .map((c) => ({
      id: `act_${c.account_id}`,
      nome: c.name ?? c.account_id,
      moeda: c.currency ?? "BRL",
      status: typeof c.account_status === "number" ? c.account_status : 0,
    }));

  return { ok: true, dados: contas };
}

/** As campanhas da conta, com `status` e `effective_status`. */
export async function lerCampanhas(
  token: string,
  contaId: string,
): Promise<ResultadoDeLeitura<CampanhaCrua[]>> {
  const url = montarUrl(`${encodeURIComponent(contaId)}/campaigns`, {
    fields: CAMPOS_DE_CAMPANHA,
    limit: "500",
  });
  return buscarPaginado<CampanhaCrua>(url, token, "campaigns");
}

/** A frase que a tela mostra quando a coluna do Connect rate não veio. */
export const AVISO_DO_CONNECT_RATE_AUSENTE =
  "The platform didn't return the Connect rate metrics in this reading: the column was left without a number (empty isn't zero) and the rest of the table is complete.";

/** Os insights do período, no nível de campanha. */
export async function lerInsights(
  token: string,
  contaId: string,
  de: string,
  ate: string,
): Promise<ResultadoDeLeitura<LinhaDeInsightCrua[]>> {
  const caminho = `${encodeURIComponent(contaId)}/insights`;
  const parametros = {
    level: "campaign",
    time_range: JSON.stringify({ since: de, until: ate }),
    limit: "500",
  };

  const leitura = await buscarPaginado<LinhaDeInsightCrua>(
    montarUrl(caminho, { ...parametros, fields: CAMPOS_DE_INSIGHTS }),
    token,
    "insights",
  );

  if (leitura.ok || leitura.falha !== "campo_invalido") return leitura;

  // O motivo CRU que a plataforma devolveu vai junto: é ele que separa "este
  // campo não existe mais nesta versão da Graph" (conserto é deploy) de "esta …
  logger.warn("[ads.meta.insights] campo inválido: repetindo sem os campos do Connect rate", {
    contexto: "insights",
    causa: leitura.falha,
    detalhe: leitura.detalhe,
  });

  const repetida = await buscarPaginado<LinhaDeInsightCrua>(
    montarUrl(caminho, { ...parametros, fields: CAMPOS_DE_INSIGHTS_SEM_CONNECT_RATE }),
    token,
    "insights",
  );

  // A repetição fecha a AÇÃO (a tela não morre) e a informação ABRE:
  if (!repetida.ok) return repetida;
  return { ...repetida, aviso: AVISO_DO_CONNECT_RATE_AUSENTE };
}
