import type { FlowBranch } from "./graph-schema";
import { fraseDaCondicao, type NomesDeValor } from "./vocabulario";

/**
 * Como uma saída do nó se chama para quem lê — na bolinha do canvas, no painel
 * da aresta e na mensagem de erro do publish.
 */
export function rotuloDoRamo(branch: FlowBranch, nomes: NomesDeValor = {}): string {
  if (branch.label !== null) return branch.label;
  if (branch.check !== null) {
    return fraseDaCondicao(branch.check.field, branch.check.op, branch.check.value, nomes);
  }
  // Inalcançável com um ramo vindo de `nodeBranches`: ou o texto já está
  // decidido, ou existe a regra para compor.
  return branch.id;
}
