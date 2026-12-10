
import { randomId } from "@/lib/random-id";
import { unknownVariables } from "./variables";
import type { Step, BranchStep, StepType } from "./types";


export type ListId = "raiz" | `${string}:sim` | `${string}:nao`;

export interface InsertionPoint {
  lista: ListId;
  indice: number;
}

export function newId(): string {
  return randomId();
}

export function emptyStep(type: StepType): Step {
  const id = newId();
  switch (type) {
    case "email":
      return { id, tipo: type, assunto: "", corpo: "", mesmaConversa: false };
    case "espera":
      return { id, tipo: type, diasUteis: 2 };
    case "ramo":
      return { id, tipo: type, condicao: { tipo: "abriu", vezes: 2, dentroDeDias: 3 }, sim: [], nao: [] };
    case "whatsapp":
      return { id, tipo: type, mensagem: "" };
    case "tarefa":
      return { id, tipo: type, titulo: "", prazoDias: 1 };
  }
}

function mapLists(steps: Step[], list: ListId, fn: (l: Step[]) => Step[]): Step[] {
  if (list === "raiz") return fn(steps);
  const [branchId, side] = list.split(":") as [string, "sim" | "nao"];
  return steps.map((p) => {
    if (p.tipo !== "ramo") return p;
    if (p.id === branchId) return { ...p, [side]: fn(p[side]) };
    return { ...p, sim: mapLists(p.sim, list, fn), nao: mapLists(p.nao, list, fn) };
  });
}


export function insertStep(steps: Step[], point: InsertionPoint, newValue: Step): Step[] {
  return mapLists(steps, point.lista, (l) => {
    const i = Math.max(0, Math.min(point.indice, l.length));
    if (newValue.tipo === "ramo") {
      return [...l.slice(0, i), { ...newValue, nao: [...newValue.nao, ...l.slice(i)] }];
    }
    return [...l.slice(0, i), newValue, ...l.slice(i)];
  });
}

export function removeStep(steps: Step[], id: string): Step[] {
  return steps
    .filter((p) => p.id !== id)
    .map((p) =>
      p.tipo === "ramo" ? { ...p, sim: removeStep(p.sim, id), nao: removeStep(p.nao, id) } : p,
    );
}

export function updateStep(steps: Step[], id: string, newValue: Step): Step[] {
  return steps.map((p) => {
    if (p.id === id) return newValue;
    if (p.tipo === "ramo") {
      return { ...p, sim: updateStep(p.sim, id, newValue), nao: updateStep(p.nao, id, newValue) };
    }
    return p;
  });
}


export function cloneWithNewIds(step: Step): Step {
  if (step.tipo === "ramo") {
    return {
      ...step,
      id: newId(),
      sim: step.sim.map(cloneWithNewIds),
      nao: step.nao.map(cloneWithNewIds),
    };
  }
  return { ...step, id: newId() };
}

export function duplicateStep(steps: Step[], id: string): Step[] {
  const out: Step[] = [];
  for (const p of steps) {
    if (p.tipo === "ramo" && p.id !== id) {
      out.push({ ...p, sim: duplicateStep(p.sim, id), nao: duplicateStep(p.nao, id) });
    } else {
      out.push(p);
    }
    if (p.id === id) out.push(cloneWithNewIds(p));
  }
  return out;
}

export function findStep(steps: Step[], id: string): Step | null {
  for (const p of steps) {
    if (p.id === id) return p;
    if (p.tipo === "ramo") {
      const found = findStep(p.sim, id) ?? findStep(p.nao, id);
      if (found) return found;
    }
  }
  return null;
}


export function numberSteps(steps: Step[]): Map<string, number> {
  const map = new Map<string, number>();
  let n = 0;
  const visit = (list: Step[]) => {
    for (const p of list) {
      map.set(p.id, ++n);
      if (p.tipo === "ramo") {
        visit(p.sim);
        visit(p.nao);
      }
    }
  };
  visit(steps);
  return map;
}

export function allSteps(steps: Step[]): Step[] {
  return steps.flatMap((p) => (p.tipo === "ramo" ? [p, ...allSteps(p.sim), ...allSteps(p.nao)] : [p]));
}


export function hasEarlierEmail(steps: Step[], id: string): boolean {
  const find = (list: Step[], alreadySawEmail: boolean): boolean | null => {
    let saw = alreadySawEmail;
    for (const p of list) {
      if (p.id === id) return saw;
      if (p.tipo === "ramo") {
        const r = find(p.sim, saw) ?? find(p.nao, saw);
        if (r !== null) return r;
      }
      if (p.tipo === "email") saw = true;
    }
    return null;
  };
  return find(steps, false) ?? false;
}

export type StepIssue =
  | "Remove the unavailable variables before activating."
  | "Enter the email subject."
  | "Write the email body."
  | "The wait must be at least 1 business day."
  | "Write the WhatsApp message."
  | "Give the task a title."
  | "The branch needs at least one step on one of the sides.";


export function validateSteps(steps: Step[]): Map<string, StepIssue[]> {
  const errors = new Map<string, StepIssue[]>();
  for (const p of allSteps(steps)) {
    const list: StepIssue[] = [];
    if (p.tipo === "email") {
      if (!p.assunto.trim() && !p.mesmaConversa) list.push("Enter the email subject.");
      if (!p.corpo.trim()) list.push("Write the email body.");
      if (unknownVariables(`${p.assunto}\n${p.corpo}`).length) list.push("Remove the unavailable variables before activating.");
    }
    if (p.tipo === "espera" && !(p.diasUteis >= 1)) {
      list.push("The wait must be at least 1 business day.");
    }
    if (p.tipo === "whatsapp" && !p.mensagem.trim()) list.push("Write the WhatsApp message.");
    if (p.tipo === "tarefa" && !p.titulo.trim()) list.push("Give the task a title.");
    if (p.tipo === "ramo" && p.sim.length === 0 && p.nao.length === 0) {
      list.push("The branch needs at least one step on one of the sides.");
    }
    if (list.length > 0) errors.set(p.id, list);
  }
  return errors;
}

export function isBranch(p: Step): p is BranchStep {
  return p.tipo === "ramo";
}
