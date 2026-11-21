/** A FRASE DO AVISO DE PASSAGEM, QUANDO O AGENTE TEM A DELE. */

/** Teto do aviso: uma bolha de WhatsApp, não um parágrafo. */
export const TETO_DA_FRASE_DO_AVISO = 320;

/** As chaves aceitas em `ai_agents.config`, na ordem de precedência. */
export const CHAVES_DA_FRASE_DO_AVISO = [
  "aviso_de_handoff",
  "aviso_de_passagem",
  "handoff_notice",
] as const;

/**
 * Lê a frase configurada do agente. `config` é o JSON cru de
 * `ai_agents.config` (`unknown` de propósito:
 */
export function lerFraseDoAvisoConfigurada(config: unknown): string | null {
  if (config === null || typeof config !== "object") return null;
  const bruto = config as Record<string, unknown>;
  for (const chave of CHAVES_DA_FRASE_DO_AVISO) {
    const valor = bruto[chave];
    if (typeof valor !== "string") continue;
    const frase = normalizarFraseDoAviso(valor);
    if (frase !== null) return frase;
  }
  return null;
}

/**
 * Espaços colapsados e bordas aparadas: a frase vai para o cliente como UMA
 * linha, e uma quebra de linha colada do JSON apareceria como bolha vazia. …
 */
export function normalizarFraseDoAviso(bruta: string): string | null {
  const frase = bruta.replace(/\s+/g, " ").trim();
  if (frase.length < 3 || frase.length > TETO_DA_FRASE_DO_AVISO) return null;
  if (!/[\p{L}\p{N}]/u.test(frase)) return null;
  return frase;
}
