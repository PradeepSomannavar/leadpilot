/** DE ONDE O JEV É SERVIDO — a TypeSafe direto, ou via OpenRouter. */
export const ORIGENS_DO_JEV = ["typesafe", "openrouter"] as const;
export type OrigemDoJev = (typeof ORIGENS_DO_JEV)[number];

/** O caminho de sempre. Escolher origem é opt-in, e o default não muda. */
export const ORIGEM_PADRAO: OrigemDoJev = "typesafe";

/** A base da API de cada origem. Sem barra final: o caminho entra por concatenação. */
const BASE: Record<OrigemDoJev, string> = {
  typesafe: "https://api.typesafe.ai",
  openrouter: "https://openrouter.ai/api",
};

/**
 * O nome do modelo em cada origem. O da TypeSafe é a VERSÃO FIXADA, não o
 * apelido `jev-latest` — o limiar de passagem para humano foi calibrado sobre …
 */
export const MODELO_DA_TYPESAFE = "jev-1.13.0";
/** O MESMO Jev, com o nome que a OpenRouter conhece. Nunca acrescente `.0`. */
export const MODELO_NA_OPENROUTER = "typesafe/jev-1.13";

const MODELO: Record<OrigemDoJev, string> = {
  typesafe: MODELO_DA_TYPESAFE,
  openrouter: MODELO_NA_OPENROUTER,
};

/**
 * A credencial que cada origem usa. A OpenRouter reaproveita a que a organização
 * já cadastrou para a conversa: é o ganho que a issue #2947 pede.
 */
const PROVEDOR: Record<OrigemDoJev, "typesafe" | "openrouter"> = {
  typesafe: "typesafe",
  openrouter: "openrouter",
};

/** O caminho que PROVA a chave em cada origem — ver o cabeçalho. */
const CAMINHO_DA_PROVA: Record<OrigemDoJev, string> = {
  typesafe: "/v1/models",
  openrouter: "/v1/key",
};

/**
 * A base PADRÃO daquela origem, sem o override da instalação. Quem monta a URL
 * de verdade é `baseDaApiDoJev` (`./cliente`), que lê `JEV_API_BASE_URL` antes …
 */
export function basePadraoDaOrigem(origem: OrigemDoJev = ORIGEM_PADRAO): string {
  return BASE[origem];
}

/** O nome do modelo daquela origem. */
export function modeloDaOrigem(origem: OrigemDoJev = ORIGEM_PADRAO): string {
  return MODELO[origem];
}

/** O provedor da credencial que aquela origem consome. */
export function provedorDaCredencial(origem: OrigemDoJev = ORIGEM_PADRAO): "typesafe" | "openrouter" {
  return PROVEDOR[origem];
}

/** O caminho em que a chave daquela origem é provada. */
export function caminhoDaProva(origem: OrigemDoJev = ORIGEM_PADRAO): string {
  return CAMINHO_DA_PROVA[origem];
}
