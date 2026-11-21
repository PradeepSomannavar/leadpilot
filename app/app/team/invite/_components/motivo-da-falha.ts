/**
 * O `reason` de `failed` em POST /api/v1/team/invite (`app/api/v1/team/invite/route.ts`)
 * é código estável de contrato de API — `tests/e2e/invite-lifecycle.spec.ts` faz …
 */
const MOTIVOS_DE_FALHA: Record<string, string> = {
  already_member: "Already a member of this organization.",
};

/** Código sem tradução conhecida: devolve o próprio código, nunca some da tela. */
export function descreverMotivoDaFalha(reason: string): string {
  return MOTIVOS_DE_FALHA[reason] ?? reason;
}
