
import { MOEDA_PADRAO, formatValorDoNegocio, parseReaisToCents } from "@/lib/money";


export const PERIODICIDADE_PADRAO = "monthly";

export const PERIODICIDADES: readonly string[] = [PERIODICIDADE_PADRAO];


export const ROTULO_DA_PERIODICIDADE: Record<string, string> = {
  monthly: "/month",
};


export interface RecorrenciaDoNegocio {
  recurring_value_cents: number | null;
  recurring_period: string | null;
  recurring_months: number | null;
}


export interface RecorrenciaNoPatch {
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  recurring_months?: number | null;
}

const FIELDS = ["recurring_value_cents", "recurring_period", "recurring_months"] as const;


export function mencionaRecorrencia(patch: RecorrenciaNoPatch): boolean {
  return FIELDS.some((field) => patch[field] !== undefined);
}


export function recorrenciaParaGravar(patch: RecorrenciaNoPatch): RecorrenciaDoNegocio {
  const value = patch.recurring_value_cents ?? null;
  if (value === null) {
    return { recurring_value_cents: null, recurring_period: null, recurring_months: null };
  }
  return {
    recurring_value_cents: value,
    recurring_period: patch.recurring_period ?? PERIODICIDADE_PADRAO,
    recurring_months: patch.recurring_months ?? null,
  };
}



export type LeituraDoFormulario =
  | { ok: true; trio: RecorrenciaDoNegocio }
  | { ok: false; campo: "valor" | "meses"; motivo: "valor_invalido" | "duracao_invalida" | "duracao_sem_mensalidade" };


export function lerRecorrenciaDoFormulario(
  amounts: string,
  months: string,
  currency: string = MOEDA_PADRAO,
): LeituraDoFormulario {
  const textOfValue = amounts.trim();
  let cents: number | null = null;
  if (textOfValue.length > 0) {
    cents = parseReaisToCents(textOfValue, currency);
    if (cents === null) return { ok: false, campo: "valor", motivo: "valor_invalido" };
  }

  const textOfMonths = months.trim();
  if (textOfMonths.length === 0) {
    return { ok: true, trio: recorrenciaParaGravar({ recurring_value_cents: cents }) };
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
    trio: recorrenciaParaGravar({ recurring_value_cents: cents, recurring_months: duration }),
  };
}

export function rotuloDaRecorrencia(
  recurringValueCents: number | null | undefined,
  frequency: string | null | undefined,
  currency: string = MOEDA_PADRAO,
  options: { semCentavos?: boolean; sufixo?: string } = {},
): string | null {
  if (recurringValueCents === null || recurringValueCents === undefined) return null;
  const suffix =
    options.sufixo ??
    ROTULO_DA_PERIODICIDADE[frequency ?? PERIODICIDADE_PADRAO] ??
    ROTULO_DA_PERIODICIDADE[PERIODICIDADE_PADRAO]!;
  return `${formatValorDoNegocio(recurringValueCents, currency, { semCentavos: options.semCentavos })}${suffix}`;
}
