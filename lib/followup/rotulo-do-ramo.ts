import type { FlowBranch } from "./graph-schema";
import { fraseDaCondicao, type NomesDeValor } from "./vocabulario";


export function rotuloDoRamo(branch: FlowBranch, names: NomesDeValor = {}): string {
  if (branch.label !== null) return branch.label;
  if (branch.check !== null) {
    return fraseDaCondicao(branch.check.field, branch.check.op, branch.check.value, names);
  }


  return branch.id;
}
