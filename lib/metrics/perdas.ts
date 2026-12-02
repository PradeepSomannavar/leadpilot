

import { MOTIVO_DA_TRANSFERENCIA } from "@/lib/leads/motivo-da-perda";
import { SEM_CATEGORIA, categoriaDoMotivo } from "@/lib/leads/motivos-de-perda-do-funil";


export { SEM_CATEGORIA };

export interface PerdaLinha {
  lost_reason: string | null;
  lost_from_stage_id: string | null;
  value_cents: number | null;
  currency: string | null;

  pipeline_id?: string | null;
}

export interface Contagem {

  chave: string;
  quantidade: number;
}

export interface TotalPorMoeda {

  moeda: string;
  quantidade: number;
  valor_cents: number;
}

export interface RelatorioDePerdas {
  porMotivo: Contagem[];
  porCategoria: Contagem[];
  porEtapa: Contagem[];
  porMoeda: TotalPorMoeda[];
  total: number;
}

export interface ContextoDaAgregacao {

  settings?: unknown;

  settingsPorFunil?: Readonly<Record<string, unknown>>;

  etapas?: Readonly<Record<string, string>>;
}

export const SEM_MOTIVO = "No reason recorded";
export const SEM_MOEDA = "no currency";
export const SEM_ETAPA = "Unknown stage";

function sort(map: Map<string, number>): Contagem[] {
  return [...map.entries()]
    .map(([key, quantity]) => ({ chave: key, quantidade: quantity }))
    .sort((a, b) => b.quantidade - a.quantidade || a.chave.localeCompare(b.chave, "pt-BR"));
}


export function agruparPerdas(
  rows: readonly PerdaLinha[],
  context: ContextoDaAgregacao & {
    categoriaDo?: (reason: string, row?: PerdaLinha) => string | undefined;
  } = {},
): RelatorioDePerdas {
  const byReason = new Map<string, number>();
  const byCategory = new Map<string, number>();
  const byStage = new Map<string, number>();
  const currencies = new Map<string, TotalPorMoeda>();
  const resolveCategory =
    context.categoriaDo ??
    ((reason: string, row?: PerdaLinha) =>
      categoriaDoMotivo(
        reason,
        (row?.pipeline_id && context.settingsPorFunil?.[row.pipeline_id]) ||
          context.settings,
      ));

  let total = 0;
  for (const row of rows) {
    const reason = row.lost_reason?.trim() || null;


    if (reason === MOTIVO_DA_TRANSFERENCIA) continue;
    total += 1;
    const labelReason = reason ?? SEM_MOTIVO;
    byReason.set(labelReason, (byReason.get(labelReason) ?? 0) + 1);

    const category = reason ? resolveCategory(reason, row) : undefined;
    const labelCategory = category?.trim() || SEM_CATEGORIA;
    byCategory.set(labelCategory, (byCategory.get(labelCategory) ?? 0) + 1);

    const stage = row.lost_from_stage_id
      ? (context.etapas?.[row.lost_from_stage_id] ?? row.lost_from_stage_id)
      : SEM_ETAPA;
    byStage.set(stage, (byStage.get(stage) ?? 0) + 1);


    const currency = row.currency?.trim() || SEM_MOEDA;
    const bucket = currencies.get(currency) ?? { moeda: currency, quantidade: 0, valor_cents: 0 };
    bucket.quantidade += 1;
    bucket.valor_cents += row.value_cents ?? 0;
    currencies.set(currency, bucket);
  }

  return {
    porMotivo: sort(byReason),
    porCategoria: sort(byCategory),
    porEtapa: sort(byStage),


    porMoeda: [...currencies.values()].sort(
      (a, b) =>
        Number(a.moeda === SEM_MOEDA) - Number(b.moeda === SEM_MOEDA) ||
        a.moeda.localeCompare(b.moeda, "pt-BR"),
    ),
    total,
  };
}
