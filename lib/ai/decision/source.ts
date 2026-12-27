
export const JEV_SOURCES = ["typesafe", "openrouter"] as const;
export type JevSource = (typeof JEV_SOURCES)[number];


export const DEFAULT_SOURCE: JevSource = "typesafe";


const BASE: Record<JevSource, string> = {
  typesafe: "https://api.typesafe.ai",
  openrouter: "https://openrouter.ai/api",
};


export const TYPESAFE_MODEL = "jev-1.13.0";

export const OPENROUTER_MODEL = "typesafe/jev-1.13";

const MODEL: Record<JevSource, string> = {
  typesafe: TYPESAFE_MODEL,
  openrouter: OPENROUTER_MODEL,
};


const PROVIDER: Record<JevSource, "typesafe" | "openrouter"> = {
  typesafe: "typesafe",
  openrouter: "openrouter",
};


const PROOF_PATH: Record<JevSource, string> = {
  typesafe: "/v1/models",
  openrouter: "/v1/key",
};


export function defaultSourceBaseUrl(origin: JevSource = DEFAULT_SOURCE): string {
  return BASE[origin];
}


export function sourceModel(origin: JevSource = DEFAULT_SOURCE): string {
  return MODEL[origin];
}


export function credentialProvider(origin: JevSource = DEFAULT_SOURCE): "typesafe" | "openrouter" {
  return PROVIDER[origin];
}


export function verificationPath(origin: JevSource = DEFAULT_SOURCE): string {
  return PROOF_PATH[origin];
}
