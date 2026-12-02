


export const CHAVE_DA_IA_COM_DONO = "ai_com_dono";


export function lerModoIaComDono(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  return (metadata as Record<string, unknown>)[CHAVE_DA_IA_COM_DONO] === true;
}


export function metadataComModoIaComDono(
  metadata: unknown,
  on: boolean,
): Record<string, unknown> {
  const base =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  if (on) return { ...base, [CHAVE_DA_IA_COM_DONO]: true };
  delete base[CHAVE_DA_IA_COM_DONO];
  return base;
}


export function modoProtegeODono(e: {
  metadata: unknown;
  assignedToUserId: string | null;
}): boolean {
  return lerModoIaComDono(e.metadata) && (e.assignedToUserId ?? null) !== null;
}


export function donoHumanoVetaIA(e: { assigneeKind: string | null; iaComDono: boolean }): boolean {
  return e.assigneeKind === "user" && !e.iaComDono;
}
