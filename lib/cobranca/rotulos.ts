import type { ErroDeLeitura, EstadoDaAssinatura } from "./vocabulario";

/**
 * O estado da assinatura em linguagem de quem opera (chaves de `t()`), para as
 * telas do dono e da empresa. `Record` exaustivo: estado novo em
 * ESTADOS_DA_ASSINATURA não compila sem rótulo.
 */
export const ROTULO_DO_ESTADO: Record<EstadoDaAssinatura, string> = {
  trial: "Free trial",
  ativa: "Up to date",
  em_atraso: "Overdue",
  cancelada: "Canceled",
};

/** O último erro de leitura em linguagem do dono (tela Clientes). */
export const ROTULO_DO_ERRO: Record<ErroDeLeitura, string> = {
  credencial_invalida: "The key no longer works",
  provedor_fora: "Provider down",
  pagamento_de_assinatura_cancelada: "Paid an already canceled subscription",
  leitura_invalida: "Customer not found at the provider",
};
