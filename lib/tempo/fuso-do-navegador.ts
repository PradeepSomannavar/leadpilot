export function fusoDoNavegador(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === "string" && tz.trim() !== "" ? tz : undefined;
  } catch {
    return undefined;
  }
}
