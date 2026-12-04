
import { PERIODICIDADE_PADRAO } from "@/lib/leads/valor-recorrente";


export interface NegocioComValor {
  status: string | null;
  closed_at: string | null;
  currency?: string | null;
  value_cents?: number | null;
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
}


export interface ParcelaDoPeriodo {

  centavos: number | null;

  negocios: number;
}


export interface BaldeDeMoeda {
  /** `null` = a organização não declarou moeda e o negócio também não. */
  moeda: string | null;
  unico_centavos: number;
  recorrente_mensal_centavos: number;
  negocios: number;
  negocios_com_recorrencia: number;
}

export interface ValoresDoPeriodo {

  base: string;

  moeda: string | null;

  moeda_mista: boolean;
  unico: ParcelaDoPeriodo;
  recorrente_mensal: ParcelaDoPeriodo;

  negocios_com_recorrencia: number;
  por_moeda: BaldeDeMoeda[];

  truncado: boolean;

  nota: string | null;
}


function cents(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}


function wonInWindow(deal: NegocioComValor, from: number, until: number): boolean {
  if (deal.status !== "won") return false;
  if (!deal.closed_at) return false;
  const when = Date.parse(deal.closed_at);
  if (!Number.isFinite(when)) return false;
  if (!Number.isFinite(from) || !Number.isFinite(until)) return false;
  return when >= from && when < until;
}

export function separarValoresDoPeriodo(entry: {
  negocios: readonly NegocioComValor[];
  janela: { from: string; to: string };
  /** Moeda da organização: reserva quando o negócio não traz a própria. */
  moedaDaOrganizacao?: string | null;

  truncado?: boolean;
}): ValoresDoPeriodo {
  const from = Date.parse(entry.janela.from);
  const until = Date.parse(entry.janela.to);
  const reservation = entry.moedaDaOrganizacao?.trim() || null;

  const buckets = new Map<string, BaldeDeMoeda>();
  let dealsWithRecurrence = 0;

  for (const deal of entry.negocios) {
    if (!wonInWindow(deal, from, until)) continue;

    const currency = deal.currency?.trim() || reservation;
    const key = currency ?? "";
    const bucket = buckets.get(key) ?? {
      moeda: currency,
      unico_centavos: 0,
      recorrente_mensal_centavos: 0,
      negocios: 0,
      negocios_com_recorrencia: 0,
    };

    bucket.negocios += 1;
    bucket.unico_centavos += cents(deal.value_cents);



    const hasRecurrence =
      deal.recurring_value_cents !== null && deal.recurring_value_cents !== undefined;
    if (hasRecurrence) {
      bucket.negocios_com_recorrencia += 1;
      dealsWithRecurrence += 1;

      const periodicity = deal.recurring_period?.trim() || PERIODICIDADE_PADRAO;
      if (periodicity === PERIODICIDADE_PADRAO) {
        bucket.recorrente_mensal_centavos += cents(deal.recurring_value_cents);
      }
    }

    buckets.set(key, bucket);
  }



  const byCurrency = [...buckets.values()].sort((a, b) => {
    const withoutA = Number(a.moeda === null);
    const withoutB = Number(b.moeda === null);
    if (withoutA !== withoutB) return withoutA - withoutB;
    return (a.moeda ?? "").localeCompare(b.moeda ?? "", "pt-BR");
  });

  const currencyMixed = byCurrency.length > 1;
  const unique = byCurrency[0];
  const truncated = entry.truncado === true;
  const dealsInPeriod = byCurrency.reduce((sum, bucket) => sum + bucket.negocios, 0);

  const note = truncated
    ? "The reading stopped at this route's page cap: the parts add up what was read and are a floor, not the period's total."
    : currencyMixed
      ? "The window has more than one currency: the top parts are null on purpose and the honest number is the one in `por_moeda`."
      : null;

  return {
    base: "WON deals with `closed_at` within the window; the one-time value is `value_cents` and the new recurrence is the monthly `recurring_value_cents`. The two parts are never added together.",
    moeda: currencyMixed ? null : (unique?.moeda ?? null),
    moeda_mista: currencyMixed,
    unico: {
      centavos: currencyMixed ? null : (unique?.unico_centavos ?? 0),
      negocios: dealsInPeriod,
    },
    recorrente_mensal: {
      centavos: currencyMixed ? null : (unique?.recorrente_mensal_centavos ?? 0),
      negocios: unique?.negocios_com_recorrencia ?? 0,
    },
    negocios_com_recorrencia: dealsWithRecurrence,
    por_moeda: byCurrency,
    truncado: truncated,
    nota: note,
  };
}
