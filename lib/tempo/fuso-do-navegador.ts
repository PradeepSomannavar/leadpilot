/** O fuso IANA que o navegador declara (`America/Mexico_City`), ou `undefined`. */
export function fusoDoNavegador(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === "string" && tz.trim() !== "" ? tz : undefined;
  } catch {
    return undefined;
  }
}
