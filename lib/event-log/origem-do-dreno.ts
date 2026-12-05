
import { AsyncLocalStorage } from "node:async_hooks";

export type OrigemDoDreno = "worker" | "request";

const context = new AsyncLocalStorage<OrigemDoDreno>();


export function withRequestOrigin<T>(fn: () => Promise<T>): Promise<T> {
  return context.run("request", fn);
}


export function origemDoDreno(): OrigemDoDreno {
  return context.getStore() ?? "worker";
}
