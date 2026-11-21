/** ESTE DRENO ESTÁ RODANDO DENTRO DE UMA REQUISIÇÃO HTTP? */
import { AsyncLocalStorage } from "node:async_hooks";

export type OrigemDoDreno = "worker" | "request";

const contexto = new AsyncLocalStorage<OrigemDoDreno>();

/** Marca `fn` como rodando dentro de uma requisição HTTP. */
export function comOrigemDeRequest<T>(fn: () => Promise<T>): Promise<T> {
  return contexto.run("request", fn);
}

/** De onde o dreno atual está rodando. Ver o cabeçalho sobre o default. */
export function origemDoDreno(): OrigemDoDreno {
  return contexto.getStore() ?? "worker";
}
