


export const AI_WITH_OWNER_KEY = "ai_com_dono";


export function readAiWithOwnerMode(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  return (metadata as Record<string, unknown>)[AI_WITH_OWNER_KEY] === true;
}


export function metadataWithAiWithOwnerMode(
  metadata: unknown,
  on: boolean,
): Record<string, unknown> {
  const base =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  if (on) return { ...base, [AI_WITH_OWNER_KEY]: true };
  delete base[AI_WITH_OWNER_KEY];
  return base;
}


export function doesModeProtectOwner(e: {
  metadata: unknown;
  assignedToUserId: string | null;
}): boolean {
  return readAiWithOwnerMode(e.metadata) && (e.assignedToUserId ?? null) !== null;
}


export function doesHumanOwnerBlockAi(e: { assigneeKind: string | null; iaComDono: boolean }): boolean {
  return e.assigneeKind === "user" && !e.iaComDono;
}
