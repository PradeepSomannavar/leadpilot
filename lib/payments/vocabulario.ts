/** O VOCABULÁRIO DO RECEBIMENTO DO CLIENTE FINAL (issue #3509). */

/** Os provedores que este degrau conhece. Um nome novo entra aqui + no adaptador de aviso. */
export const RECEIPT_PROVIDERS = ["infinitepay"] as const;
export type ReceiptProvider = (typeof RECEIPT_PROVIDERS)[number];

/** O nome do provedor como a pessoa o conhece — o que a timeline escreve. */
export const PROVIDER_NAME: Record<ReceiptProvider, string> = { infinitepay: "InfinitePay" };

export function isReceiptProvider(raw: string): raw is ReceiptProvider {
  return (RECEIPT_PROVIDERS as readonly string[]).includes(raw);
}

/**
 * O estado do recebimento — o MESMO vocabulário do CHECK da tabela (migration
 * 9312).
 */
export const RECEIPT_STATUSES = [
  "pendente",
  "paga",
  "expirada",
  "cancelada",
  "estornada",
] as const;
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number];

/** Os nomes de evento que CONFIRMAM pagamento. */
export const PAYMENT_EVENTS = ["paid", "settled", "payment.paid", "pago", "aprovado"] as const;

/** Evento de pagamento já não vale mais (estorno/cancelamento): não vira `paga`. */
export const CLOSING_EVENTS = ["refunded", "canceled", "cancelled", "expired", "estornado"] as const;

/** O corpo de um aviso de pagamento é pequeno: id do evento e alguns campos. */
export const BODY_LIMIT = 1_048_576;

/**
 * Teto do valor. Não é regra de negócio: é o limite em que um `valor` absurdo
 * (dígito a mais, centavos em unidade errada) para de ser possível sem alguém …
 */
export const MAX_VALUE_CENTS = 100_000_000;

/** O id do pagamento no provedor cabe em 128 caracteres em qualquer formato que já vimos. */
export const MAX_EXTERNAL_ID_LENGTH = 128;
