
export function callbacksHabilitados(followup: unknown): boolean {
  if (followup === null || typeof followup !== "object" || Array.isArray(followup)) {
    return true;
  }
  return !("callback_enabled" in followup && followup.callback_enabled === false);
}


export function podeExporScheduleFollowup<T>(
  followup: unknown,
  knobs: T | undefined,
): knobs is T {
  return knobs !== undefined && callbacksHabilitados(followup);
}


export function filtrarToolsComCallbackDesabilitado(
  toolIds: readonly string[],
  followup: unknown,
): string[] {
  return callbacksHabilitados(followup)
    ? [...toolIds]
    : toolIds.filter((id) => id !== "crm_schedule_followup");
}
