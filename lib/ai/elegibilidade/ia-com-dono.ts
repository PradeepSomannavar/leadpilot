/**
 * O MODO "IA COM O DONO" — a IA responde uma conversa que já tem atendente,
 * sem soltar o dono (#3967, fatia 1).
 */

/** Chave dentro de `conversations.metadata`. */
export const CHAVE_DA_IA_COM_DONO = "ai_com_dono";

/**
 * O modo está ligado? Só o booleano `true` liga — `"true"`, `1`, `"sim"` e
 * qualquer outra coisa são ausência, pela mesma régua de `force_human`.
 */
export function lerModoIaComDono(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  return (metadata as Record<string, unknown>)[CHAVE_DA_IA_COM_DONO] === true;
}

/**
 * O metadata NOVO, com o modo ligado ou desligado. Preserva todo o resto do
 * jsonb:
 */
export function metadataComModoIaComDono(
  metadata: unknown,
  ligado: boolean,
): Record<string, unknown> {
  const base =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  if (ligado) return { ...base, [CHAVE_DA_IA_COM_DONO]: true };
  delete base[CHAVE_DA_IA_COM_DONO];
  return base;
}

/** O modo está ligado E existe um dono para proteger. */
export function modoProtegeODono(e: {
  metadata: unknown;
  assignedToUserId: string | null;
}): boolean {
  return lerModoIaComDono(e.metadata) && (e.assignedToUserId ?? null) !== null;
}

/** A REGRA: o dono humano veta a IA? */
export function donoHumanoVetaIA(e: { assigneeKind: string | null; iaComDono: boolean }): boolean {
  return e.assigneeKind === "user" && !e.iaComDono;
}
