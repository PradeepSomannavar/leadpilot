



import type { Logger } from "@/lib/agent-engine/obs/logger";





export type FimDoDesligamento = "encerrado" | "prazo-estourado";

export interface DepsDoDesligamento {

  prazoMs: number;

  sinal: NodeJS.Signals;

  emVoo: () => number;




  aoSinal: () => void;




  encerrar: () => Promise<void>;
  log: Logger;

  agora?: () => number;
}

export async function desligarNoPrazo(deps: DepsDoDesligamento): Promise<FimDoDesligamento> {
  const now = deps.agora ?? ((): number => Date.now());
  const start = now();



  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<"prazo-estourado">((resolve) => {
    timer = setTimeout(() => resolve("prazo-estourado"), deps.prazoMs);
  });

  deps.aoSinal();
  deps.log.info("sinal recebido — parando de claimar e drenando jobs em curso", {
    signal: deps.sinal,
    in_flight: deps.emVoo(),


    prazo_total_ms: deps.prazoMs,
  });

  const closing = deps.encerrar();


  void closing.catch(() => undefined);
  const end = await Promise.race([closing.then(() => "encerrado" as const), deadline]);
  clearTimeout(timer);

  if (end === "prazo-estourado") {
    deps.log.error("shutdown: total deadline exceeded — exiting without waiting", {
      grace_ms: deps.prazoMs,

      decorrido_ms: now() - start,
      in_flight: deps.emVoo(),
    });
    return end;
  }

  deps.log.info("worker encerrado limpo", { decorrido_ms: now() - start });
  return end;
}
