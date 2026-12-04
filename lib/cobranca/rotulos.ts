import type { ReadError, SubscriptionState } from "./vocabulario";

export const STATE_LABEL: Record<SubscriptionState, string> = {
  trial: "Free trial",
  ativa: "Up to date",
  em_atraso: "Overdue",
  cancelada: "Canceled",
};

export const ERROR_LABEL: Record<ReadError, string> = {
  credencial_invalida: "The key no longer works",
  provedor_fora: "Provider down",
  pagamento_de_assinatura_cancelada: "Paid an already canceled subscription",
  leitura_invalida: "Customer not found at the provider",
};
