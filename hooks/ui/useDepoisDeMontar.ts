import { useSyncExternalStore } from "react";

/** Loja que nunca muda: o valor não vem de fora, vem de ONDE a leitura acontece. */
const semAssinatura = () => () => {};
const noCliente = () => true;
const noServidor = () => false;

/**
 * `true` só DEPOIS da hidratação — e `false` no servidor E no primeiro render do
 * cliente, que é justamente o da hidratação (`getServerSnapshot`).
 */
export function useDepoisDeMontar(): boolean {
  return useSyncExternalStore(semAssinatura, noCliente, noServidor);
}
