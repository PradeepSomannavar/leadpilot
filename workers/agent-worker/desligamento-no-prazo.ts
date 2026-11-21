/**
 * O prazo total do desligamento do worker (#2823) — num módulo, e não inline no
 * `main.ts`, por um motivo de prova:
 */
import type { Logger } from "@/lib/agent-engine/obs/logger";

/**
 * `encerrado` = laços, drain e pool fecharam dentro do prazo, exit limpo.
 * `prazo-estourado` = o prazo venceu com trabalho ainda em curso;
 */
export type FimDoDesligamento = "encerrado" | "prazo-estourado";

export interface DepsDoDesligamento {
  /** Prazo total, em ms, contado DO SINAL até o exit — `SHUTDOWN_GRACE_MS`. */
  prazoMs: number;
  /** Só para o log: qual sinal disparou. */
  sinal: NodeJS.Signals;
  /** Jobs em curso — só o tamanho é lido, para o log e para a evidência. */
  emVoo: () => number;
  /**
   * Efeitos síncronos do sinal: aborta os laços, fecha o healthz, para os
   * intervalos. Roda com o prazo JÁ correndo — fechar isso pode bloquear.
   */
  aoSinal: () => void;
  /**
   * O que o prazo TEM de cobrir, na ordem do chamador: laços, `workerLoop`,
   * drain dos jobs em voo e `pool.end()`.
   */
  encerrar: () => Promise<void>;
  log: Logger;
  /** Injetável para o teste medir sem depender do relógio de parede. */
  agora?: () => number;
}

export async function desligarNoPrazo(deps: DepsDoDesligamento): Promise<FimDoDesligamento> {
  const agora = deps.agora ?? ((): number => Date.now());
  const inicio = agora();

  // (1) O RELÓGIO ARMA AQUI — antes do `aoSinal` e de qualquer `await`. É a
  // linha inteira da issue:
  let timer: NodeJS.Timeout | undefined;
  const prazo = new Promise<"prazo-estourado">((resolve) => {
    timer = setTimeout(() => resolve("prazo-estourado"), deps.prazoMs);
  });

  deps.aoSinal();
  deps.log.info("sinal recebido — parando de claimar e drenando jobs em curso", {
    signal: deps.sinal,
    in_flight: deps.emVoo(),
    // O prazo TOTAL, não o que sobra: é este número que tem de caber no
    // `stop_grace_period` que o kit passa ao `docker stop`.
    prazo_total_ms: deps.prazoMs,
  });

  const encerramento = deps.encerrar();
  // O prazo pode vencer primeiro, e aí o processo sai no `process.exit` do
  // chamador com a promessa de encerramento ainda em voo:
  void encerramento.catch(() => undefined);
  const fim = await Promise.race([encerramento.then(() => "encerrado" as const), prazo]);
  clearTimeout(timer);

  if (fim === "prazo-estourado") {
    deps.log.error("shutdown: total deadline exceeded — exiting without waiting", {
      grace_ms: deps.prazoMs,
      // Medido, não estimado: é o que a evidência da issue precisa mostrar.
      decorrido_ms: agora() - inicio,
      in_flight: deps.emVoo(),
    });
    return fim;
  }

  deps.log.info("worker encerrado limpo", { decorrido_ms: agora() - inicio });
  return fim;
}
