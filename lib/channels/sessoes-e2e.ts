
export const NOMES_DE_SESSAO_E2E = [
  "e2e-queue-session",
  "e2e-radar-session",
  "e2e-numero-conectado",
] as const;

export type NomeDeSessaoE2E = (typeof NOMES_DE_SESSAO_E2E)[number];

export function ehNomeDeSessaoE2E(name: string | null | undefined): name is NomeDeSessaoE2E {
  return typeof name === "string" && (NOMES_DE_SESSAO_E2E as readonly string[]).includes(name);
}
