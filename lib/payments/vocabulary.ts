
export const RECEIPT_PROVIDERS = ["infinitepay"] as const;
export type ReceiptProvider = (typeof RECEIPT_PROVIDERS)[number];

export const PROVIDER_NAME: Record<ReceiptProvider, string> = { infinitepay: "InfinitePay" };

export function isReceiptProvider(raw: string): raw is ReceiptProvider {
  return (RECEIPT_PROVIDERS as readonly string[]).includes(raw);
}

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

export const CLOSING_EVENTS = ["refunded", "canceled", "cancelled", "expired", "estornado"] as const;

export const BODY_LIMIT = 1_048_576;

export const MAX_VALUE_CENTS = 100_000_000;

export const MAX_EXTERNAL_ID_LENGTH = 128;
