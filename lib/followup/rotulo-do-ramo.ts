import type { FlowBranch } from "./graph-schema";
import { conditionPhrase, type ValueNames } from "./vocabulario";


export function branchLabel(branch: FlowBranch, names: ValueNames = {}): string {
  if (branch.label !== null) return branch.label;
  if (branch.check !== null) {
    return conditionPhrase(branch.check.field, branch.check.op, branch.check.value, names);
  }


  return branch.id;
}
