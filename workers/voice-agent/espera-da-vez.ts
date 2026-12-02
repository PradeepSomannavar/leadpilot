



export const ESPERAS_DA_VEZ = ["low", "medium", "high", "auto"] as const;
export type EsperaDaVez = (typeof ESPERAS_DA_VEZ)[number];

export const ESPERA_DA_VEZ_PADRAO: EsperaDaVez = "low";

export function esperaDaVez(value: string | undefined): EsperaDaVez {
  const normalizado = value?.trim().toLowerCase() ?? "";
  return (ESPERAS_DA_VEZ as readonly string[]).includes(normalizado)
    ? (normalizado as EsperaDaVez)
    : ESPERA_DA_VEZ_PADRAO;
}
