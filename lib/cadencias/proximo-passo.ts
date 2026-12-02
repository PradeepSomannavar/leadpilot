
import type { Passo } from "./tipos";


export function passoParaExecutar(steps: Passo[], currentStepId: string | null): Passo | null {
  if (currentStepId === null) return steps[0] ?? null;
  return findStepLocal(steps, currentStepId);
}

function findStepLocal(steps: Passo[], id: string): Passo | null {
  for (const p of steps) {
    if (p.id === id) return p;
    if (p.tipo === "ramo") {
      const found = findStepLocal(p.sim, id) ?? findStepLocal(p.nao, id);
      if (found) return found;
    }
  }
  return null;
}


export function proximoIrmao(steps: Passo[], idCurrent: string): Passo | null {
  const found = searchAtList(steps, idCurrent);
  return found ?? null;
}


function searchAtList(list: Passo[], idCurrent: string): Passo | null | undefined {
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


export function primeiroDoLado(branch: Extract<Passo, { tipo: "ramo" }>, side: "sim" | "nao"): Passo | null {
  return branch[side][0] ?? null;
}
