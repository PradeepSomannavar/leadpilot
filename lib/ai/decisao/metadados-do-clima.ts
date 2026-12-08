
export const MOOD_KEYS = {

  nota: "sentiment_score",

  motor: "sentiment_engine",

  notaDoJev: "sentiment_jev_score",

  modeloDoJev: "sentiment_jev_model",

  limiar: "sentiment_threshold",
} as const;

export type MoodEngine = "jev" | "llm";
