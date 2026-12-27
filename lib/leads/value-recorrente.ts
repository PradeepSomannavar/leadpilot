
import { DEFAULT_CURRENCY, formatDealValue, parseCurrencyToCents } from "@/lib/money";


export const DEFAULT_FREQUENCY = "monthly";

export const PERIODICIDADES: readonly string[] = [DEFAULT_FREQUENCY];


export const FREQUENCY_LABEL: Record<string, string> = {
  monthly: "/month",
};


export interface DealRecurrence {
  recurring_value_cents: number | null;
  recurring_period: string | null;
  recurring_months: number | null;
}


export interface RecurrenceInPatch {
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  recurring_months?: number | null;
}

const FIELDS = ["recurring_value_cents", "recurring_period", "recurring_months"] as const;


export function mentionsRecurrence(patch: RecurrenceInPatch): boolean {
  return FIELDS.some((field) => patch[field] !== undefined);
}


export function recurrenceToSave(patch: RecurrenceInPatch): DealRecurrence {
  const value = patch.recurring_value_cents ?? null;
  if (value === null) {
    return { recurring_value_cents: null, recurring_period: null, recurring_months: null };
  }
  return {
    recurring_value_cents: value,
    recurring_period: patch.recurring_period ?? DEFAULT_FREQUENCY,
    recurring_months: patch.recurring_months ?? null,
  };
}



export type LeituraDoFormulario =
  | { ok: true; trio: DealRecurrence }
  | { ok: false; campo: "valor" | "meses"; motivo: "valor_invalido" | "duracao_invalida" | "duracao_sem_mensalidade" };


export function readFormRecurrence(
  amounts: string,
  months: string,
  currency: string = DEFAULT_CURRENCY,
): LeituraDoFormulario {
  const textOfValue = amounts.trim();
  let cents: number | null = null;
  if (textOfValue.length > 0) {
    cents = parseCurrencyToCents(textOfValue, currency);
    if (cents === null) return { ok: false, campo: "valor", motivo: "valor_invalido" };
  }

  const textOfMonths = months.trim();
  if (textOfMonths.length === 0) {
    return { ok: true, trio: recurrenceToSave({ recurring_value_cents: cents }) };
  }
  if (cents === null) {
    return { ok: false, campo: "valor", motivo: "duracao_sem_mensalidade" };
  }


  if (!/^\d+$/.test(textOfMonths)) {
    return { ok: false, campo: "meses", motivo: "duracao_invalida" };
  }
  const duration = Number.parseInt(textOfMonths, 10);
  if (duration < 1 || duration > 600) {
    return { ok: false, campo: "meses", motivo: "duracao_invalida" };
  }
  return {
    ok: true,
    trio: recurrenceToSave({ recurring_value_cents: cents, recurring_months: duration }),
  };
}

export function recurrenceLabel(
  recurringValueCents: number | null | undefined,
  frequency: string | null | undefined,
  currency: string = DEFAULT_CURRENCY,
  options: { semCentavos?: boolean; sufixo?: string } = {},
): string | null {
  if (recurringValueCents === null || recurringValueCents === undefined) return null;
  const suffix =
    options.sufixo ??
    FREQUENCY_LABEL[frequency ?? DEFAULT_FREQUENCY] ??
    FREQUENCY_LABEL[DEFAULT_FREQUENCY]!;
  return `${formatDealValue(recurringValueCents, currency, { semCentavos: options.semCentavos })}${suffix}`;
}
