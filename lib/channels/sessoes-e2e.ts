
export const E2E_SESSION_NAMES = [
  "e2e-queue-session",
  "e2e-radar-session",
  "e2e-numero-conectado",
] as const;

export type E2ESessionName = (typeof E2E_SESSION_NAMES)[number];

export function isE2ESessionName(name: string | null | undefined): name is E2ESessionName {
  return typeof name === "string" && (E2E_SESSION_NAMES as readonly string[]).includes(name);
}
