export function dayWithoutWindowMessage(publishedHours: boolean): string {
  return publishedHours
    ? "This day is outside the published schedule (day off or no office hours)."
    : "No schedule published yet — no day opens.";
}

export const OLD_GENERIC_NO_SLOTS_MESSAGE =
  "No published time slots on this day.";
