/**
 * Quanto o modelo de voz espera antes de decidir que o cliente terminou de
 * falar (`eagerness` do `semantic_vad` da Realtime API).
 */
export const ESPERAS_DA_VEZ = ["low", "medium", "high", "auto"] as const;
export type EsperaDaVez = (typeof ESPERAS_DA_VEZ)[number];

export const ESPERA_DA_VEZ_PADRAO: EsperaDaVez = "low";

export function esperaDaVez(valor: string | undefined): EsperaDaVez {
  const normalizado = valor?.trim().toLowerCase() ?? "";
  return (ESPERAS_DA_VEZ as readonly string[]).includes(normalizado)
    ? (normalizado as EsperaDaVez)
    : ESPERA_DA_VEZ_PADRAO;
}
