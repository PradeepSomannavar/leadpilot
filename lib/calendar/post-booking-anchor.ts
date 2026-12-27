
export function anchorOnDashboardClose(
  bookedInstant: string | null | undefined,
  startOfDay: (d: Date) => Date,
): Date | null {
  if (!bookedInstant) return null;

  const when = new Date(bookedInstant);
  if (Number.isNaN(when.getTime())) return null;

  return startOfDay(when);
}
