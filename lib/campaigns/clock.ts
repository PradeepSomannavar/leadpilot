
export function hourInTimeZone(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    hourCycle: "h23",
    timeZone: timezone,
  }).formatToParts(instant);
  return Number(parts.find((p) => p.type === "hour")?.value ?? "0");
}
