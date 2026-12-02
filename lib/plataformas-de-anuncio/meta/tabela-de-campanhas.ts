
import type { CampanhaCrua, LinhaDeInsightCrua, MetricaIndicada, AcaoDaPlataforma } from "./insights";
import type { LinhaDeCampanha, ResultadoDaCampanha } from "../types";


export const ROTULO_POR_INDICADOR: Record<string, string> = {
  "onsite_conversion.messaging_conversation_started_7d": "Conversations started",
  "onsite_conversion.messaging_first_reply": "First replies",
  "offsite_conversion.fb_pixel_lead": "Registrations",
  "offsite_conversion.fb_pixel_purchase": "Purchases",
  "offsite_conversion.fb_pixel_complete_registration": "Completed registrations",
  "offsite_conversion.fb_pixel_add_to_cart": "Adds to cart",
  "offsite_conversion.fb_pixel_initiate_checkout": "Checkouts started",
  onsite_conversion_lead_grouped: "Registrations",
  lead: "Registrations",
  leadgen_grouped: "Form registrations",
  link_click: "Link clicks",
  landing_page_view: "Page views",
  post_engagement: "Engagements",
  page_engagement: "Page engagements",
  video_view: "Video views",
  purchase: "Purchases",
  app_install: "App installs",
  reach: "Reach",
  impressions: "Impressions",
};


export function limparIndicador(indicator: string | null): string | null {
  if (!indicator) return null;
  return indicator.startsWith("actions:") ? indicator.slice("actions:".length) : indicator;
}


export function rotuloDoIndicador(indicator: string | null): string | null {
  const clean = limparIndicador(indicator);
  if (!clean) return null;
  return ROTULO_POR_INDICADOR[clean] ?? clean.replace(/[._]/g, " ");
}


export function numeroOuNulo(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}


export function valorIndicado(metric: MetricaIndicada[] | undefined): {
  valor: number | null;
  indicador: string | null;
} {
  const first = metric?.[0];
  if (!first) return { valor: null, indicador: null };
  return {
    valor: numeroOuNulo(first.values?.[0]?.value),
    indicador: first.indicator ?? null,
  };
}


export function somaDeAcoes(actions: AcaoDaPlataforma[] | undefined): number | null {
  if (!actions || actions.length === 0) return null;
  let total = 0;
  let occurred = false;
  for (const action of actions) {
    const n = numeroOuNulo(action.value);
    if (n !== null) {
      total += n;
      occurred = true;
    }
  }
  return occurred ? total : null;
}


export function calcularHookRate(
  plays: number | null,
  impressions: number | null,
): number | null {
  if (plays === null || impressions === null || impressions === 0) return null;
  return (plays / impressions) * 100;
}


const TYPES_OF_VISUALIZATION_OF_PAGE = [
  "landing_page_view",
  "omni_landing_page_view",
] as const;


export function valorDaAcao(
  actions: AcaoDaPlataforma[] | undefined,
  types: readonly string[] = TYPES_OF_VISUALIZATION_OF_PAGE,
): number | null {
  if (!actions || actions.length === 0) return null;
  for (const type of types) {
    const n = numeroOuNulo(actions.find((action) => action.action_type === type)?.value);
    if (n !== null) return n;
  }
  return null;
}


export function calcularConnectRate(
  visualizationsOfPage: number | null,
  clicksInLink: number | null,
): number | null {
  if (visualizationsOfPage === null || clicksInLink === null || clicksInLink === 0) {
    return null;
  }
  return (visualizationsOfPage / clicksInLink) * 100;
}


export function custoPorResultado(
  ofPlatform: number | null,
  spend: number | null,
  result: number | null,
): number | null {
  if (ofPlatform !== null) return ofPlatform;
  if (spend === null || result === null || result === 0) return null;
  return spend / result;
}

function extractResult(row: LinhaDeInsightCrua): ResultadoDaCampanha {
  const result = valorIndicado(row.results);
  const cost = valorIndicado(row.cost_per_result);
  const spend = numeroOuNulo(row.spend);

  return {
    valor: result.valor,
    custoPorResultado: custoPorResultado(cost.valor, spend, result.valor),


    indicador: result.indicador ?? cost.indicador,
  };
}


export type CriterioDeOrdenacao = "mais_recentes" | "mais_antigas" | "status";


export const ORDEM_PADRAO: CriterioDeOrdenacao = "mais_recentes";


function instant(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}


function compareInstants(
  a: number | null,
  b: number | null,
  moreRecentFirst: boolean,
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return moreRecentFirst ? b - a : a - b;
}


function compareByDate(
  a: LinhaDeCampanha,
  b: LinhaDeCampanha,
  moreRecentFirst: boolean,
): number {
  const byCreation = compareInstants(
    instant(a.criadaEm),
    instant(b.criadaEm),
    moreRecentFirst,
  );
  if (byCreation !== 0) return byCreation;
  return compareInstants(instant(a.iniciadaEm), instant(b.iniciadaEm), moreRecentFirst);
}


function rangeOfStatus(row: LinhaDeCampanha): number {
  const state = row.veiculacao ?? row.status;
  if (state === null) return 2;
  return state === "ACTIVE" ? 0 : 1;
}


export function ordenarCampanhas(
  rows: readonly LinhaDeCampanha[],
  criterion: CriterioDeOrdenacao = ORDEM_PADRAO,
): LinhaDeCampanha[] {
  const sorted = [...rows];

  // exemplo) cai na PADRÃO — nunca em "ordem de entrada", que é o defeito que …
  const effective: CriterioDeOrdenacao =
    criterion === "mais_antigas" || criterion === "status" ? criterion : ORDEM_PADRAO;
  if (effective === "status") {
    sorted.sort(
      (a, b) => rangeOfStatus(a) - rangeOfStatus(b) || compareByDate(a, b, true),
    );
    return sorted;
  }
  sorted.sort((a, b) => compareByDate(a, b, effective === "mais_recentes"));
  return sorted;
}


export function montarTabelaDeCampanhas(
  campaigns: CampanhaCrua[],
  insights: LinhaDeInsightCrua[],
): LinhaDeCampanha[] {
  const byId = new Map<string, CampanhaCrua>();
  for (const campaign of campaigns) {
    if (campaign.id) byId.set(campaign.id, campaign);
  }

  const seen = new Set<string>();
  const rows: LinhaDeCampanha[] = [];

  for (const insight of insights) {
    const id = insight.campaign_id;
    if (!id) continue;
    seen.add(id);
    const campaign = byId.get(id);

    const impressions = numeroOuNulo(insight.impressions);
    const plays = somaDeAcoes(insight.video_play_actions);


    const connectRate = calcularConnectRate(
      valorDaAcao(insight.actions),
      numeroOuNulo(insight.inline_link_clicks),
    );

    rows.push({
      campanhaId: id,

      nome: campaign?.name ?? insight.campaign_name ?? id,
      status: campaign?.status ?? null,
      veiculacao: campaign?.effective_status ?? null,
      objetivo: campaign?.objective ?? null,


      criadaEm: campaign?.created_time ?? null,
      iniciadaEm: campaign?.start_time ?? null,
      resultado: extractResult(insight),
      gasto: numeroOuNulo(insight.spend),
      impressoes: impressions,
      alcance: numeroOuNulo(insight.reach),
      cpm: numeroOuNulo(insight.cpm),
      ctr: numeroOuNulo(insight.ctr),
      connectRate,
      frequencia: numeroOuNulo(insight.frequency),
      cpc: numeroOuNulo(insight.cpc),
      hookRate: calcularHookRate(plays, impressions),
      thruPlays: somaDeAcoes(insight.video_thruplay_watched_actions),
    });
  }

  for (const campaign of campaigns) {
    if (!campaign.id || seen.has(campaign.id)) continue;
    rows.push({
      campanhaId: campaign.id,
      nome: campaign.name ?? campaign.id,
      status: campaign.status ?? null,
      veiculacao: campaign.effective_status ?? null,
      objetivo: campaign.objective ?? null,
      criadaEm: campaign.created_time ?? null,
      iniciadaEm: campaign.start_time ?? null,
      resultado: { valor: null, custoPorResultado: null, indicador: null },
      gasto: null,
      impressoes: null,
      alcance: null,
      cpm: null,
      ctr: null,
      connectRate: null,
      frequencia: null,
      cpc: null,
      hookRate: null,
      thruPlays: null,
    });
  }

  return ordenarCampanhas(rows);
}
