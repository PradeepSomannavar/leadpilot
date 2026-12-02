import { z } from "zod";

const idOfPlan = z.string().uuid();

export function selecionarPlanoDoLink(
  request: string | string[] | undefined,
  offered: readonly { id: string }[],
  initialDefault: string | undefined,
  hasInvitation: boolean,
): { planoInicial: string | undefined; linkInvalido: boolean; linkEscolheuPlano: boolean } {
  if (hasInvitation || request === undefined) {
    return { planoInicial: initialDefault, linkInvalido: false, linkEscolheuPlano: false };
  }
  const id = idOfPlan.safeParse(request);
  const plan = id.success ? offered.find((p) => p.id === id.data) : undefined;
  return {
    planoInicial: plan?.id ?? initialDefault,
    linkInvalido: !plan && offered.length > 0,
    linkEscolheuPlano: Boolean(plan),
  };
}
