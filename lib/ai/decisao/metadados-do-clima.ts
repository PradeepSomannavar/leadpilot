/**
 * AS CHAVES DO CLIMA — o que o worker grava em `messages.metadata` e manda no
 * `ai.sentiment_alert`, num lugar só.
 */
export const CHAVES_DO_CLIMA = {
  /** A nota que decidiu, de 0 (irritado) a 1. */
  nota: "sentiment_score",
  /** Quem mediu a nota que decidiu. */
  motor: "sentiment_engine",
  /** A nota do Jev, também em observação — é o par da concordância. */
  notaDoJev: "sentiment_jev_score",
  /** A versão do Jev que respondeu. */
  modeloDoJev: "sentiment_jev_model",
  /**
   * O limiar COM O QUAL a nota foi cortada naquela decisão — o
   * `config.sentiment_threshold` do agente da conversa (#2216), ou o padrão do …
   */
  limiar: "sentiment_threshold",
} as const;

export type MotorDoClima = "jev" | "llm";
