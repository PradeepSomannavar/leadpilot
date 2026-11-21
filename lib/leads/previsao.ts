/** Previsão ponderada do funil — A REGRA PURA (issue #1535). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { PERIODICIDADE_PADRAO } from "@/lib/leads/valor-recorrente";
import { lerPaginado } from "@/lib/supabase/pagina";

export type FonteDeProbabilidade = "etapa" | "ia_quando_houver";

export const FONTE_PADRAO: FonteDeProbabilidade = "etapa";

/** O que a regra precisa saber de cada etapa. */
export interface EtapaDaPrevisao {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;
  /** `null` = etapa sem probabilidade calibrada → balde "sem probabilidade". */
  win_probability: number | null;
}

/** O que a regra precisa saber de cada negócio ABERTO. */
export interface LeadDaPrevisao {
  id: string;
  stage_id: string | null;
  status: string;
  value_cents: number | null;
  currency: string | null;
  /** Coluna `date` do Postgres: `"YYYY-MM-DD"` ou `null`. */
  expected_close_date: string | null;
  /** A mensalidade nova (fatia 1 da #3602). `null` = negócio de valor único. */
  recurring_value_cents?: number | null;
  /** `"monthly"` na v1; ausente com mensalidade presente também é mensal. */
  recurring_period?: string | null;
  /** Duração em meses; `null` = sem prazo. A projeção NÃO multiplica por ela. */
  recurring_months?: number | null;
  /** De `crm_lead_scores`, quando a fonte é `ia_quando_houver`. 0–100. */
  ai_probability?: number | null;
}

/** Uma das duas parcelas de um balde — o MESMO par bruto/ponderado, duas vezes. */
export interface ParcelaDoBalde {
  bruto_cents: number;
  ponderado_cents: number;
}

/** Um recorte por moeda: o valor bruto, o ponderado e quantos negócios. */
export interface Balde {
  moeda: string;
  /**
   * ⚠️ SÓ A PARCELA ÚNICA (`unico.bruto_cents`). O nome é o de antes da #3602 e
   * continua igual de propósito:
   */
  bruto_cents: number;
  /** ⚠️ SÓ A PARCELA ÚNICA (`unico.ponderado_cents`), pela mesma razão. */
  ponderado_cents: number;
  /** Negócios abertos neste balde (únicos e recorrentes juntos). */
  n: number;
  /** O valor ÚNICO projetado: `value_cents` × probabilidade. */
  unico: ParcelaDoBalde;
  /** A MENSALIDADE projetada: `recurring_value_cents` mensal × a mesma probabilidade. */
  recorrente_mensal: ParcelaDoBalde;
}

/**
 * Recorrência que a projeção MENSAL não soma: periodicidade que este build não
 * projeta por mês (hoje o CHECK do banco só aceita `monthly`, mas o vocabulário …
 */
export interface RecorrenciaForaDoMes {
  moeda: string;
  bruto_cents: number;
  ponderado_cents: number;
  n: number;
}

/** Um mês de `expected_close_date`, dentro de uma moeda. */
export interface FaixaDeMes extends Balde {
  /** `"YYYY-MM"`. */
  mes: string;
}

export interface Previsao {
  fonte: FonteDeProbabilidade;
  /** Por moeda × mês de `expected_close_date`, em ordem de moeda e de mês. */
  meses: FaixaDeMes[];
  /** Por moeda. NUNCA um total único: moeda diferente não soma. */
  totais: Balde[];
  /** Negócios abertos sem data prevista — valor visível, cronograma ausente. */
  sem_data: Balde[];
  /**
   * Negócios em etapa sem probabilidade (ou sem pontuação da IA, quando a
   * fonte é `ia_quando_houver`). Reportado à parte, com o valor real.
   */
  sem_probabilidade: Balde[];
  /**
   * Recorrências que a parcela `recorrente_mensal` NÃO soma por não serem
   * mensais — visíveis com o valor, e fora do cronograma de propósito.
   */
  recorrencia_nao_mensal: RecorrenciaForaDoMes[];
}

const parcelaVazia = (): ParcelaDoBalde => ({ bruto_cents: 0, ponderado_cents: 0 });

const baldeVazio = (moeda: string): Balde => ({
  moeda,
  bruto_cents: 0,
  ponderado_cents: 0,
  n: 0,
  unico: parcelaVazia(),
  recorrente_mensal: parcelaVazia(),
});

/** Soma UM negócio no balde, nas duas parcelas. */
function somar(alvo: Balde, unico: ParcelaDoBalde, recorrenteMensal: ParcelaDoBalde): void {
  alvo.unico.bruto_cents += unico.bruto_cents;
  alvo.unico.ponderado_cents += unico.ponderado_cents;
  alvo.recorrente_mensal.bruto_cents += recorrenteMensal.bruto_cents;
  alvo.recorrente_mensal.ponderado_cents += recorrenteMensal.ponderado_cents;
  alvo.bruto_cents += unico.bruto_cents;
  alvo.ponderado_cents += unico.ponderado_cents;
  alvo.n += 1;
}

/** ISO 4217 em caixa alta; sem moeda declarada o funil é BRL, como o resto da tela. */
function moedaDe(lead: LeadDaPrevisao): string {
  const bruta = (lead.currency ?? "").trim().toUpperCase();
  return bruta || "BRL";
}

function dentroDe0a100(valor: number | null | undefined): number | null {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return null;
  return Math.max(0, Math.min(100, Math.round(valor)));
}

/** Centavos que uma coluna de valor pode somar. */
function centavos(valor: number | null | undefined): number {
  if (typeof valor !== "number" || !Number.isFinite(valor)) return 0;
  return Math.max(0, Math.round(valor));
}

/**
 * A recorrência de UM negócio, separada no que esta projeção soma e no que ela
 * reporta à parte.
 */
function recorrenciaDoLead(lead: LeadDaPrevisao): { mensal: number; foraDoMes: number } {
  const valor = centavos(lead.recurring_value_cents);
  if (valor === 0) return { mensal: 0, foraDoMes: 0 };
  const periodicidade = (lead.recurring_period ?? "").trim() || PERIODICIDADE_PADRAO;
  return periodicidade === PERIODICIDADE_PADRAO
    ? { mensal: valor, foraDoMes: 0 }
    : { mensal: 0, foraDoMes: valor };
}

/** A probabilidade de UM negócio, em 0–100, ou `null` quando não há calibração. */
export function probabilidadeDoLead(
  lead: LeadDaPrevisao,
  etapa: EtapaDaPrevisao | undefined,
  fonte: FonteDeProbabilidade,
): number | null {
  // Sem etapa não há desfecho conhecido (lead órfão ou etapa de outro funil).
  if (!etapa) return null;
  // Ganho e perda são estrutura, não calibração: 100 e 0 implícitos, sem gravar.
  if (etapa.is_won) return 100;
  if (etapa.is_lost) return 0;
  if (fonte === "ia_quando_houver") {
    const daIa = dentroDe0a100(lead.ai_probability);
    if (daIa !== null) return daIa;
  }
  return dentroDe0a100(etapa.win_probability);
}

function acumular(baldes: Map<string, Balde>, moeda: string): Balde {
  const existente = baldes.get(moeda);
  if (existente) return existente;
  const novo = baldeVazio(moeda);
  baldes.set(moeda, novo);
  return novo;
}

const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;

/** A previsão de um funil: negócios ABERTOS agrupados por moeda × mês. */
export function previsao(
  leadsAbertos: readonly LeadDaPrevisao[],
  etapas: readonly EtapaDaPrevisao[],
  opcoes: { fonte: FonteDeProbabilidade },
): Previsao {
  const fonte = opcoes.fonte === "ia_quando_houver" ? "ia_quando_houver" : "etapa";
  const porId = new Map(etapas.map((e) => [e.id, e]));

  const meses = new Map<string, FaixaDeMes>();
  const totais = new Map<string, Balde>();
  const semData = new Map<string, Balde>();
  const semProbabilidade = new Map<string, Balde>();
  const recorrenciaNaoMensal = new Map<string, RecorrenciaForaDoMes>();

  for (const lead of leadsAbertos) {
    if (lead.status !== "open") continue;

    const moeda = moedaDe(lead);
    const bruto = Math.max(0, lead.value_cents ?? 0);
    const { mensal, foraDoMes } = recorrenciaDoLead(lead);
    const prob = probabilidadeDoLead(
      lead,
      lead.stage_id ? porId.get(lead.stage_id) : undefined,
      fonte,
    );

    // RECORRÊNCIA QUE A PROJEÇÃO MENSAL NÃO SOMA: reportada com o valor, antes
    // de qualquer `continue`, para não sumir com o negócio que a carrega.
    if (foraDoMes > 0) {
      const baldeFora = recorrenciaNaoMensal.get(moeda) ?? {
        moeda,
        bruto_cents: 0,
        ponderado_cents: 0,
        n: 0,
      };
      baldeFora.bruto_cents += foraDoMes;
      baldeFora.ponderado_cents += prob === null ? 0 : Math.round((foraDoMes * prob) / 100);
      baldeFora.n += 1;
      recorrenciaNaoMensal.set(moeda, baldeFora);
    }

    // SEM PROBABILIDADE: não pesa e não some. Vem antes da data de propósito —
    // um negócio sem probabilidade e sem data é incerto nos DOIS eixos, e …
    if (prob === null) {
      somar(
        acumular(semProbabilidade, moeda),
        { bruto_cents: bruto, ponderado_cents: 0 },
        { bruto_cents: mensal, ponderado_cents: 0 },
      );
      continue;
    }

    // AS DUAS PARCELAS, e a MESMA probabilidade nas duas: o que muda entre elas
    // é o que o cliente paga de uma vez e o que ele passa a pagar todo mês, não …
    const unico = { bruto_cents: bruto, ponderado_cents: Math.round((bruto * prob) / 100) };
    const recorrenteMensal = {
      bruto_cents: mensal,
      ponderado_cents: Math.round((mensal * prob) / 100),
    };

    somar(acumular(totais, moeda), unico, recorrenteMensal);

    const data = lead.expected_close_date;
    if (!data || !DATA_VALIDA.test(data)) {
      somar(acumular(semData, moeda), unico, recorrenteMensal);
      continue;
    }

    const mes = data.slice(0, 7);
    const chave = `${moeda}::${mes}`;
    const faixa = meses.get(chave) ?? { ...baldeVazio(moeda), mes };
    somar(faixa, unico, recorrenteMensal);
    meses.set(chave, faixa);
  }

  // Baldes de moedas diferentes nunca se misturam: a ordem é a da moeda, e a
  // genérica serve aos `Balde` e às `RecorrenciaForaDoMes`.
  const ordenar = <T extends { moeda: string }>(a: T, b: T) => a.moeda.localeCompare(b.moeda);

  return {
    fonte,
    meses: [...meses.values()].sort(
      (a, b) => ordenar(a, b) || a.mes.localeCompare(b.mes),
    ),
    totais: [...totais.values()].sort(ordenar),
    sem_data: [...semData.values()].sort(ordenar),
    sem_probabilidade: [...semProbabilidade.values()].sort(ordenar),
    recorrencia_nao_mensal: [...recorrenciaNaoMensal.values()].sort(ordenar),
  };
}

/** A fonte declarada no funil, com o padrão quando não há nada declarado. */
export function fontePrevisao(settings: unknown): FonteDeProbabilidade {
  const previsaoSettings =
    typeof settings === "object" && settings !== null
      ? (settings as Record<string, unknown>).previsao
      : undefined;
  const fonte =
    typeof previsaoSettings === "object" && previsaoSettings !== null
      ? (previsaoSettings as Record<string, unknown>).fonte
      : undefined;
  return fonte === "ia_quando_houver" ? "ia_quando_houver" : FONTE_PADRAO;
}

/** A previsão de um funil como `carregarPrevisao` a entrega. */
export type PrevisaoCarregada = Previsao & { pipeline_id: string; truncado?: true };

/** Carrega e calcula a previsão de UM funil. */
export async function carregarPrevisao(
  supabase: SupabaseClient,
  entrada: { organizationId: string; pipelineId: string; requestId: string },
): Promise<PrevisaoCarregada> {
  const { organizationId, pipelineId, requestId } = entrada;

  const { data: funil, error: funilErr } = await supabase
    .from("crm_pipelines")
    .select("id, settings")
    .eq("id", pipelineId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (funilErr) throw new Error(funilErr.message);
  if (!funil) throw new ApiError(404, "not_found", undefined, requestId, "Pipeline not found.");

  const fonte = fontePrevisao(funil.settings);

  // O PostgREST corta TODA resposta em `max_rows` (1000, `supabase/config.toml`)
  // sem erro:
  const [etapasRes, leadsLidos, scoresLidos] = await Promise.all([
    supabase
      .from("crm_stages")
      .select("id, name, is_won, is_lost, win_probability")
      .eq("organization_id", organizationId)
      .eq("pipeline_id", pipelineId)
      .eq("is_archived", false)
      .order("position", { ascending: true }),
    lerPaginado<LeadDaPrevisao>((inicio, fim, contar) =>
      supabase
        .from("crm_leads")
        .select<string, LeadDaPrevisao>(
          "id, stage_id, status, value_cents, currency, expected_close_date, " +
            "recurring_value_cents, recurring_period, recurring_months",
          contar ? { count: "exact" } : undefined,
        )
        .eq("organization_id", organizationId)
        .eq("pipeline_id", pipelineId)
        .eq("status", "open")
        .order("id", { ascending: true })
        .range(inicio, fim),
    ),
    // Os scores são lidos SÓ para a fonte `ia_quando_houver`, e SÓ os dos
    // negócios abertos DESTE funil:
    fonte === "ia_quando_houver"
      ? lerPaginado<{ lead_id: string; ai_probability: number | null }>((inicio, fim, contar) =>
          supabase
            .from("crm_lead_scores")
            .select<string, { lead_id: string; ai_probability: number | null }>(
              "lead_id, ai_probability, crm_leads!inner(pipeline_id, status)",
              contar ? { count: "exact" } : undefined,
            )
            .eq("organization_id", organizationId)
            .eq("crm_leads.pipeline_id", pipelineId)
            .eq("crm_leads.status", "open")
            .order("lead_id", { ascending: true })
            .range(inicio, fim),
        )
      : Promise.resolve({ linhas: [], truncado: false, erro: null }),
  ]);

  if (etapasRes.error) throw new Error(etapasRes.error.message);
  if (leadsLidos.erro) throw new Error(leadsLidos.erro);
  if (scoresLidos.erro) throw new Error(scoresLidos.erro);

  const probabilidadesDaIa = new Map<string, number | null>();
  for (const linha of scoresLidos.linhas) {
    probabilidadesDaIa.set(linha.lead_id, linha.ai_probability);
  }

  const etapas = (etapasRes.data ?? []) as unknown as EtapaDaPrevisao[];
  const leads = leadsLidos.linhas.map((l) => ({
    ...l,
    ai_probability: probabilidadesDaIa.get(l.id) ?? null,
  }));

  // Score cortado também é recorte: o negócio sem score cai em silêncio para a
  // probabilidade da etapa, então o aviso vale para as duas leituras.
  const truncado = leadsLidos.truncado || scoresLidos.truncado;

  return {
    pipeline_id: funil.id,
    ...previsao(leads, etapas, { fonte }),
    ...(truncado ? { truncado: true as const } : {}),
  };
}
