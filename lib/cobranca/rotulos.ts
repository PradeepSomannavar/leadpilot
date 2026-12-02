import type { ErroDeLeitura, EstadoDaAssinatura } from "./vocabulario";

export const ROTULO_DO_ESTADO: Record<EstadoDaAssinatura, string> = {
  trial: "Free trial",
  ativa: "Up to date",
  em_atraso: "Overdue",
  cancelada: "Canceled",
};

export const ROTULO_DO_ERRO: Record<ErroDeLeitura, string> = {
  credencial_invalida: "The key no longer works",
  provedor_fora: "Provider down",
  pagamento_de_assinatura_cancelada: "Paid an already canceled subscription",
  leitura_invalida: "Customer not found at the provider",
};
