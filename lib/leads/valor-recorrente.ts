/** O VALOR RECORRENTE DO NEGÓCIO — a régua pura da fatia 1 da issue #3602. */
import { MOEDA_PADRAO, formatValorDoNegocio, parseReaisToCents } from "@/lib/money";

/** A periodicidade da v1. `text` no banco (vocabulário aberto, como o `layer`). */
export const PERIODICIDADE_PADRAO = "monthly";

/** As periodicidades que este build conhece — o CHECK da migration espelha. */
export const PERIODICIDADES: readonly string[] = [PERIODICIDADE_PADRAO];

/** Como a periodicidade aparece colada ao valor (`R$ 500/mês`). */
export const ROTULO_DA_PERIODICIDADE: Record<string, string> = {
  monthly: "/month",
};

/** O trio como ele existe na linha do banco. */
export interface RecorrenciaDoNegocio {
  recurring_value_cents: number | null;
  recurring_period: string | null;
  recurring_months: number | null;
}

/** O que uma escrita pode mencionar — cada chave é opcional. */
export interface RecorrenciaNoPatch {
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  recurring_months?: number | null;
}

const CAMPOS = ["recurring_value_cents", "recurring_period", "recurring_months"] as const;

/** Esta escrita menciona o recorrente? */
export function mencionaRecorrencia(patch: RecorrenciaNoPatch): boolean {
  return CAMPOS.some((campo) => patch[campo] !== undefined);
}

/** O trio que vai para o banco, já coerente. */
export function recorrenciaParaGravar(patch: RecorrenciaNoPatch): RecorrenciaDoNegocio {
  const valor = patch.recurring_value_cents ?? null;
  if (valor === null) {
    return { recurring_value_cents: null, recurring_period: null, recurring_months: null };
  }
  return {
    recurring_value_cents: valor,
    recurring_period: patch.recurring_period ?? PERIODICIDADE_PADRAO,
    recurring_months: patch.recurring_months ?? null,
  };
}

/** `"R$ 500/mês"` — ou `null` quando o negócio não tem recorrência. */
/** O que o formulário conseguiu ler dos dois campos de texto. */
export type LeituraDoFormulario =
  | { ok: true; trio: RecorrenciaDoNegocio }
  | { ok: false; campo: "valor" | "meses"; motivo: "valor_invalido" | "duracao_invalida" | "duracao_sem_mensalidade" };

/**
 * Lê os dois campos como o formulário os entrega (texto) e devolve o trio que
 * vai para a API — OU o motivo da recusa, para o campo certo ficar vermelho.
 */
export function lerRecorrenciaDoFormulario(
  reais: string,
  meses: string,
  moeda: string = MOEDA_PADRAO,
): LeituraDoFormulario {
  const textoDoValor = reais.trim();
  let centavos: number | null = null;
  if (textoDoValor.length > 0) {
    centavos = parseReaisToCents(textoDoValor, moeda);
    if (centavos === null) return { ok: false, campo: "valor", motivo: "valor_invalido" };
  }

  const textoDosMeses = meses.trim();
  if (textoDosMeses.length === 0) {
    return { ok: true, trio: recorrenciaParaGravar({ recurring_value_cents: centavos }) };
  }
  if (centavos === null) {
    return { ok: false, campo: "valor", motivo: "duracao_sem_mensalidade" };
  }
  // Só dígitos: "12 meses" e "1,5" são recusados em vez de virarem 12 e 1 em
  // silêncio — a duração é um número de meses inteiro, e o CHECK do banco …
  if (!/^\d+$/.test(textoDosMeses)) {
    return { ok: false, campo: "meses", motivo: "duracao_invalida" };
  }
  const duracao = Number.parseInt(textoDosMeses, 10);
  if (duracao < 1 || duracao > 600) {
    return { ok: false, campo: "meses", motivo: "duracao_invalida" };
  }
  return {
    ok: true,
    trio: recorrenciaParaGravar({ recurring_value_cents: centavos, recurring_months: duracao }),
  };
}

export function rotuloDaRecorrencia(
  recurringValueCents: number | null | undefined,
  periodicidade: string | null | undefined,
  moeda: string = MOEDA_PADRAO,
  opcoes: { semCentavos?: boolean; sufixo?: string } = {},
): string | null {
  if (recurringValueCents === null || recurringValueCents === undefined) return null;
  const sufixo =
    opcoes.sufixo ??
    ROTULO_DA_PERIODICIDADE[periodicidade ?? PERIODICIDADE_PADRAO] ??
    ROTULO_DA_PERIODICIDADE[PERIODICIDADE_PADRAO]!;
  return `${formatValorDoNegocio(recurringValueCents, moeda, { semCentavos: opcoes.semCentavos })}${sufixo}`;
}
