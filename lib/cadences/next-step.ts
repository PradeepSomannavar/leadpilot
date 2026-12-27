
import type { Step } from "./types";


export function stepToExecute(steps: Step[], currentStepId: string | null): Step | null {
  if (currentStepId === null) return steps[0] ?? null;
  return findStepLocal(steps, currentStepId);
}

function findStepLocal(steps: Step[], id: string): Step | null {
  for (const p of steps) {
    if (p.id === id) return p;
    if (p.tipo === "ramo") {
      const found = findStepLocal(p.sim, id) ?? findStepLocal(p.nao, id);
      if (found) return found;
    }
  }
  return null;
}


export function nextSibling(steps: Step[], idCurrent: string): Step | null {
  const found = searchAtList(steps, idCurrent);
  return found ?? null;
}


function searchAtList(list: Step[], idCurrent: string): Step | null | undefined {
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p) continue;
    if (p.id === idCurrent) return list[i + 1] ?? null;
    if (p.tipo === "ramo") {
      const inYes = searchAtList(p.sim, idCurrent);
      if (inYes !== undefined) return inYes;
      const inNot = searchAtList(p.nao, idCurrent);
      if (inNot !== undefined) return inNot;
    }
  }
  return undefined;
}


export function firstOnSide(branch: Extract<Step, { tipo: "ramo" }>, side: "sim" | "nao"): Step | null {
  return branch[side][0] ?? null;
}
