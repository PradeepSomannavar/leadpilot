/** O VOCABULÁRIO DO RECEBIMENTO DO CLIENTE FINAL (issue #3509). */

/** Os provedores que este degrau conhece. Um nome novo entra aqui + no adaptador de aviso. */
export const PROVEDORES_DE_RECEBIMENTO = ["infinitepay"] as const;
export type ProvedorDeRecebimento = (typeof PROVEDORES_DE_RECEBIMENTO)[number];

/** O nome do provedor como a pessoa o conhece — o que a timeline escreve. */
export const NOME_DO_PROVEDOR: Record<ProvedorDeRecebimento, string> = { infinitepay: "InfinitePay" };

export function ehProvedorDeRecebimento(bruto: string): bruto is ProvedorDeRecebimento {
  return (PROVEDORES_DE_RECEBIMENTO as readonly string[]).includes(bruto);
}

/**
 * O estado do recebimento — o MESMO vocabulário do CHECK da tabela (migration
 * 9312).
 */
export const SITUACOES_DO_RECEBIMENTO = [
  "pendente",
  "paga",
  "expirada",
  "cancelada",
  "estornada",
] as const;
export type SituacaoDoRecebimento = (typeof SITUACOES_DO_RECEBIMENTO)[number];

/** Os nomes de evento que CONFIRMAM pagamento. */
export const EVENTOS_QUE_PAGAM = ["paid", "settled", "payment.paid", "pago", "aprovado"] as const;

/** Evento de pagamento já não vale mais (estorno/cancelamento): não vira `paga`. */
export const EVENTOS_QUE_ENCERRAM = ["refunded", "canceled", "cancelled", "expired", "estornado"] as const;

/** O corpo de um aviso de pagamento é pequeno: id do evento e alguns campos. */
export const LIMITE_DO_CORPO = 1_048_576;

/**
 * Teto do valor. Não é regra de negócio: é o limite em que um `valor` absurdo
 * (dígito a mais, centavos em unidade errada) para de ser possível sem alguém …
 */
export const VALOR_MAXIMO_CENTS = 100_000_000;

/** O id do pagamento no provedor cabe em 128 caracteres em qualquer formato que já vimos. */
export const TAMANHO_MAXIMO_DO_ID_EXTERNO = 128;
