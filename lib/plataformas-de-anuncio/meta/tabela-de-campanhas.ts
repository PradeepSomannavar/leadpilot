/** Onde as duas leituras viram UMA tabela. */
import type { CampanhaCrua, LinhaDeInsightCrua, MetricaIndicada, AcaoDaPlataforma } from "./insights";
import type { LinhaDeCampanha, ResultadoDaCampanha } from "../types";

/** Rótulo legível para o `indicator` que a plataforma devolve. */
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

/** `actions:offsite_conversion.fb_pixel_lead` → `offsite_conversion.fb_pixel_lead`. */
export function limparIndicador(indicador: string | null): string | null {
  if (!indicador) return null;
  return indicador.startsWith("actions:") ? indicador.slice("actions:".length) : indicador;
}

/**
 * O rótulo para a tela. Fallback legibiliza o action_type cru em vez de esconder
 * a coluna: saber que são "fb pixel custom" é pouco, mas é mais que nada.
 */
export function rotuloDoIndicador(indicador: string | null): string | null {
  const limpo = limparIndicador(indicador);
  if (!limpo) return null;
  return ROTULO_POR_INDICADOR[limpo] ?? limpo.replace(/[._]/g, " ");
}

/** String da plataforma → número, ou `null`. */
export function numeroOuNulo(valor: string | number | undefined | null): number | null {
  if (valor === undefined || valor === null || valor === "") return null;
  const n = typeof valor === "number" ? valor : Number(valor);
  return Number.isFinite(n) ? n : null;
}

/** Extrai o primeiro valor de uma métrica rotulada (`results`, `cost_per_result`). */
export function valorIndicado(metrica: MetricaIndicada[] | undefined): {
  valor: number | null;
  indicador: string | null;
} {
  const primeira = metrica?.[0];
  if (!primeira) return { valor: null, indicador: null };
  return {
    valor: numeroOuNulo(primeira.values?.[0]?.value),
    indicador: primeira.indicator ?? null,
  };
}

/** Soma as entradas de uma métrica de vídeo. */
export function somaDeAcoes(acoes: AcaoDaPlataforma[] | undefined): number | null {
  if (!acoes || acoes.length === 0) return null;
  let total = 0;
  let houve = false;
  for (const acao of acoes) {
    const n = numeroOuNulo(acao.value);
    if (n !== null) {
      total += n;
      houve = true;
    }
  }
  return houve ? total : null;
}

/** Hook Rate = reproduções de vídeo ÷ impressões × 100. */
export function calcularHookRate(
  reproducoes: number | null,
  impressoes: number | null,
): number | null {
  if (reproducoes === null || impressoes === null || impressoes === 0) return null;
  return (reproducoes / impressoes) * 100;
}

/** Os `action_type` que contam como visualização da página, em ordem de preferência. */
const TIPOS_DE_VISUALIZACAO_DA_PAGINA = [
  "landing_page_view",
  "omni_landing_page_view",
] as const;

/** O valor de UMA ação pelo `action_type`, ou `null`. */
export function valorDaAcao(
  acoes: AcaoDaPlataforma[] | undefined,
  tipos: readonly string[] = TIPOS_DE_VISUALIZACAO_DA_PAGINA,
): number | null {
  if (!acoes || acoes.length === 0) return null;
  for (const tipo of tipos) {
    const n = numeroOuNulo(acoes.find((acao) => acao.action_type === tipo)?.value);
    if (n !== null) return n;
  }
  return null;
}

/** Connect rate = visualizações da página ÷ cliques no link × 100. */
export function calcularConnectRate(
  visualizacoesDaPagina: number | null,
  cliquesNoLink: number | null,
): number | null {
  if (visualizacoesDaPagina === null || cliquesNoLink === null || cliquesNoLink === 0) {
    return null;
  }
  return (visualizacoesDaPagina / cliquesNoLink) * 100;
}

/** O custo por resultado, com fallback declarado. */
export function custoPorResultado(
  daPlataforma: number | null,
  gasto: number | null,
  resultado: number | null,
): number | null {
  if (daPlataforma !== null) return daPlataforma;
  if (gasto === null || resultado === null || resultado === 0) return null;
  return gasto / resultado;
}

function extrairResultado(linha: LinhaDeInsightCrua): ResultadoDaCampanha {
  const resultado = valorIndicado(linha.results);
  const custo = valorIndicado(linha.cost_per_result);
  const gasto = numeroOuNulo(linha.spend);

  return {
    valor: resultado.valor,
    custoPorResultado: custoPorResultado(custo.valor, gasto, resultado.valor),
    // O indicador de `results` manda; o de `cost_per_result` é o mesmo na
    // prática, e usá-lo como reserva cobre a linha que traz um e não o outro.
    indicador: resultado.indicador ?? custo.indicador,
  };
}

/** As ordens que a tela oferece para a tabela (#3911). */
export type CriterioDeOrdenacao = "mais_recentes" | "mais_antigas" | "status";

/** A ordem em que a tabela abre quando ninguém escolheu nada. */
export const ORDEM_PADRAO: CriterioDeOrdenacao = "mais_recentes";

/** Data da plataforma (`2026-08-14T09:31:10+0000`) → milissegundos, ou `null`. */
function instante(valor: string | null | undefined): number | null {
  if (!valor) return null;
  const ms = Date.parse(valor);
  return Number.isNaN(ms) ? null : ms;
}

/** Compara dois instantes, com a ausência SEMPRE no fim — nas duas direções. */
function compararInstantes(
  a: number | null,
  b: number | null,
  maisRecentePrimeiro: boolean,
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return maisRecentePrimeiro ? b - a : a - b;
}

/** Criação manda; `start_time` desempata (duas campanhas do mesmo rascunho). */
function compararPorData(
  a: LinhaDeCampanha,
  b: LinhaDeCampanha,
  maisRecentePrimeiro: boolean,
): number {
  const porCriacao = compararInstantes(
    instante(a.criadaEm),
    instante(b.criadaEm),
    maisRecentePrimeiro,
  );
  if (porCriacao !== 0) return porCriacao;
  return compararInstantes(instante(a.iniciadaEm), instante(b.iniciadaEm), maisRecentePrimeiro);
}

/** A faixa de cada linha na ordem "ativas primeiro". */
function faixaDeStatus(linha: LinhaDeCampanha): number {
  const estado = linha.veiculacao ?? linha.status;
  if (estado === null) return 2;
  return estado === "ACTIVE" ? 0 : 1;
}

/** Ordena as linhas para a tela, sem tocar no array recebido. */
export function ordenarCampanhas(
  linhas: readonly LinhaDeCampanha[],
  criterio: CriterioDeOrdenacao = ORDEM_PADRAO,
): LinhaDeCampanha[] {
  const ordenadas = [...linhas];
  // Critério desconhecido (valor de um `select` que mudou de vocabulário, por
  // exemplo) cai na PADRÃO — nunca em "ordem de entrada", que é o defeito que …
  const efetivo: CriterioDeOrdenacao =
    criterio === "mais_antigas" || criterio === "status" ? criterio : ORDEM_PADRAO;
  if (efetivo === "status") {
    ordenadas.sort(
      (a, b) => faixaDeStatus(a) - faixaDeStatus(b) || compararPorData(a, b, true),
    );
    return ordenadas;
  }
  ordenadas.sort((a, b) => compararPorData(a, b, efetivo === "mais_recentes"));
  return ordenadas;
}

/** Cruza campanhas e insights numa tabela. */
export function montarTabelaDeCampanhas(
  campanhas: CampanhaCrua[],
  insights: LinhaDeInsightCrua[],
): LinhaDeCampanha[] {
  const porId = new Map<string, CampanhaCrua>();
  for (const campanha of campanhas) {
    if (campanha.id) porId.set(campanha.id, campanha);
  }

  const vistos = new Set<string>();
  const linhas: LinhaDeCampanha[] = [];

  for (const insight of insights) {
    const id = insight.campaign_id;
    if (!id) continue;
    vistos.add(id);
    const campanha = porId.get(id);

    const impressoes = numeroOuNulo(insight.impressions);
    const reproducoes = somaDeAcoes(insight.video_play_actions);
    // Os dois números do Connect rate vêm do MESMO payload de insights — ver
    // CAMPOS_DE_INSIGHTS:
    const connectRate = calcularConnectRate(
      valorDaAcao(insight.actions),
      numeroOuNulo(insight.inline_link_clicks),
    );

    linhas.push({
      campanhaId: id,
      // O nome do insight é o do período; o do cadastro é o atual.
      nome: campanha?.name ?? insight.campaign_name ?? id,
      status: campanha?.status ?? null,
      veiculacao: campanha?.effective_status ?? null,
      objetivo: campanha?.objective ?? null,
      // Sem cadastro não há data: a linha veio só do insight (campanha
      // apagada entre as duas chamadas).
      criadaEm: campanha?.created_time ?? null,
      iniciadaEm: campanha?.start_time ?? null,
      resultado: extrairResultado(insight),
      gasto: numeroOuNulo(insight.spend),
      impressoes,
      alcance: numeroOuNulo(insight.reach),
      cpm: numeroOuNulo(insight.cpm),
      ctr: numeroOuNulo(insight.ctr),
      connectRate,
      frequencia: numeroOuNulo(insight.frequency),
      cpc: numeroOuNulo(insight.cpc),
      hookRate: calcularHookRate(reproducoes, impressoes),
      thruPlays: somaDeAcoes(insight.video_thruplay_watched_actions),
    });
  }

  for (const campanha of campanhas) {
    if (!campanha.id || vistos.has(campanha.id)) continue;
    linhas.push({
      campanhaId: campanha.id,
      nome: campanha.name ?? campanha.id,
      status: campanha.status ?? null,
      veiculacao: campanha.effective_status ?? null,
      objetivo: campanha.objective ?? null,
      criadaEm: campanha.created_time ?? null,
      iniciadaEm: campanha.start_time ?? null,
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

  return ordenarCampanhas(linhas);
}
