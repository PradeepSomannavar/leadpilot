

import { TRANSFER_REASON } from "@/lib/leads/motivo-da-perda";
import { UNCATEGORIZED, reasonCategory } from "@/lib/leads/motivos-de-perda-do-funil";


export { UNCATEGORIZED };

export interface LossRow {
  lost_reason: string | null;
  lost_from_stage_id: string | null;
  value_cents: number | null;
  currency: string | null;

  pipeline_id?: string | null;
}

export interface Count {

  chave: string;
  quantidade: number;
}

export interface TotalByCurrency {

  moeda: string;
  quantidade: number;
  valor_cents: number;
}

export interface LossReport {
  porMotivo: Count[];
  porCategoria: Count[];
  porEtapa: Count[];
  porMoeda: TotalByCurrency[];
  total: number;
}

export interface AggregationContext {

  settings?: unknown;

  settingsPorFunil?: Readonly<Record<string, unknown>>;

  etapas?: Readonly<Record<string, string>>;
}

export const NO_REASON = "No reason recorded";
export const NO_CURRENCY = "no currency";
export const NO_STAGE = "Unknown stage";

function sort(map: Map<string, number>): Count[] {
  return [...map.entries()]
    .map(([key, quantity]) => ({ chave: key, quantidade: quantity }))
    .sort((a, b) => b.quantidade - a.quantidade || a.chave.localeCompare(b.chave, "pt-BR"));
}


export function groupLosses(
  rows: readonly LossRow[],
  context: AggregationContext & {
    categoriaDo?: (reason: string, row?: LossRow) => string | undefined;
  } = {},
): LossReport {
  const byReason = new Map<string, number>();
  const byCategory = new Map<string, number>();
  const byStage = new Map<string, number>();
  const currencies = new Map<string, TotalByCurrency>();
  const resolveCategory =
    context.categoriaDo ??
    ((reason: string, row?: LossRow) =>
      reasonCategory(
        reason,
        (row?.pipeline_id && context.settingsPorFunil?.[row.pipeline_id]) ||
          context.settings,
      ));

  let total = 0;
  for (const row of rows) {
    const reason = row.lost_reason?.trim() || null;


    if (reason === TRANSFER_REASON) continue;
    total += 1;
    const labelReason = reason ?? NO_REASON;
    byReason.set(labelReason, (byReason.get(labelReason) ?? 0) + 1);

    const category = reason ? resolveCategory(reason, row) : undefined;
    const labelCategory = category?.trim() || UNCATEGORIZED;
    byCategory.set(labelCategory, (byCategory.get(labelCategory) ?? 0) + 1);

    const stage = row.lost_from_stage_id
      ? (context.etapas?.[row.lost_from_stage_id] ?? row.lost_from_stage_id)
      : NO_STAGE;
    byStage.set(stage, (byStage.get(stage) ?? 0) + 1);


    const currency = row.currency?.trim() || NO_CURRENCY;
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
        Number(a.moeda === NO_CURRENCY) - Number(b.moeda === NO_CURRENCY) ||
        a.moeda.localeCompare(b.moeda, "pt-BR"),
    ),
    total,
  };
}
