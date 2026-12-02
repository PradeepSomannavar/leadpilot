
export const ORIGENS_DO_JEV = ["typesafe", "openrouter"] as const;
export type OrigemDoJev = (typeof ORIGENS_DO_JEV)[number];


export const ORIGEM_PADRAO: OrigemDoJev = "typesafe";


const BASE: Record<OrigemDoJev, string> = {
  typesafe: "https://api.typesafe.ai",
  openrouter: "https://openrouter.ai/api",
};


export const MODELO_DA_TYPESAFE = "jev-1.13.0";

export const MODELO_NA_OPENROUTER = "typesafe/jev-1.13";

const MODEL: Record<OrigemDoJev, string> = {
  typesafe: MODELO_DA_TYPESAFE,
  openrouter: MODELO_NA_OPENROUTER,
};


const PROVIDER: Record<OrigemDoJev, "typesafe" | "openrouter"> = {
  typesafe: "typesafe",
  openrouter: "openrouter",
};


const PROOF_PATH: Record<OrigemDoJev, string> = {
  typesafe: "/v1/models",
  openrouter: "/v1/key",
};


export function basePadraoDaOrigem(origin: OrigemDoJev = ORIGEM_PADRAO): string {
  return BASE[origin];
}


export function modeloDaOrigem(origin: OrigemDoJev = ORIGEM_PADRAO): string {
  return MODEL[origin];
}


export function provedorDaCredencial(origin: OrigemDoJev = ORIGEM_PADRAO): "typesafe" | "openrouter" {
  return PROVIDER[origin];
}


export function caminhoDaProva(origin: OrigemDoJev = ORIGEM_PADRAO): string {
  return PROOF_PATH[origin];
}
