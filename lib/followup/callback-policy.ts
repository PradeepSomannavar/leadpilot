
export function callbacksEnabled(followup: unknown): boolean {
  if (followup === null || typeof followup !== "object" || Array.isArray(followup)) {
    return true;
  }
  return !("callback_enabled" in followup && followup.callback_enabled === false);
}


export function canExposeScheduleFollowup<T>(
  followup: unknown,
  knobs: T | undefined,
): knobs is T {
  return knobs !== undefined && callbacksEnabled(followup);
}


export function filterToolsWithDisabledCallback(
  toolIds: readonly string[],
  followup: unknown,
): string[] {
  return callbacksEnabled(followup)
    ? [...toolIds]
    : toolIds.filter((id) => id !== "crm_schedule_followup");
}
