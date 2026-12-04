
import { randomId } from "@/lib/random-id";
import { variaveisDesconhecidas } from "./variaveis";
import type { Passo, PassoRamo, TipoDePasso } from "./tipos";


export type IdDaLista = "raiz" | `${string}:sim` | `${string}:nao`;

export interface PontoDeInsercao {
  lista: IdDaLista;
  indice: number;
}

export function novoId(): string {
  return randomId();
}

export function passoVazio(type: TipoDePasso): Passo {
  const id = novoId();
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

function mapLists(steps: Passo[], list: IdDaLista, fn: (l: Passo[]) => Passo[]): Passo[] {
  if (list === "raiz") return fn(steps);
  const [branchId, side] = list.split(":") as [string, "sim" | "nao"];
  return steps.map((p) => {
    if (p.tipo !== "ramo") return p;
    if (p.id === branchId) return { ...p, [side]: fn(p[side]) };
    return { ...p, sim: mapLists(p.sim, list, fn), nao: mapLists(p.nao, list, fn) };
  });
}


export function inserirPasso(steps: Passo[], point: PontoDeInsercao, newValue: Passo): Passo[] {
  return mapLists(steps, point.lista, (l) => {
    const i = Math.max(0, Math.min(point.indice, l.length));
    if (newValue.tipo === "ramo") {
      return [...l.slice(0, i), { ...newValue, nao: [...newValue.nao, ...l.slice(i)] }];
    }
    return [...l.slice(0, i), newValue, ...l.slice(i)];
  });
}

export function removerPasso(steps: Passo[], id: string): Passo[] {
  return steps
    .filter((p) => p.id !== id)
    .map((p) =>
      p.tipo === "ramo" ? { ...p, sim: removerPasso(p.sim, id), nao: removerPasso(p.nao, id) } : p,
    );
}

export function atualizarPasso(steps: Passo[], id: string, newValue: Passo): Passo[] {
  return steps.map((p) => {
    if (p.id === id) return newValue;
    if (p.tipo === "ramo") {
      return { ...p, sim: atualizarPasso(p.sim, id, newValue), nao: atualizarPasso(p.nao, id, newValue) };
    }
    return p;
  });
}


export function clonarComIdsNovos(step: Passo): Passo {
  if (step.tipo === "ramo") {
    return {
      ...step,
      id: novoId(),
      sim: step.sim.map(clonarComIdsNovos),
      nao: step.nao.map(clonarComIdsNovos),
    };
  }
  return { ...step, id: novoId() };
}

export function duplicarPasso(steps: Passo[], id: string): Passo[] {
  const out: Passo[] = [];
  for (const p of steps) {
    if (p.tipo === "ramo" && p.id !== id) {
      out.push({ ...p, sim: duplicarPasso(p.sim, id), nao: duplicarPasso(p.nao, id) });
    } else {
      out.push(p);
    }
    if (p.id === id) out.push(clonarComIdsNovos(p));
  }
  return out;
}

export function encontrarPasso(steps: Passo[], id: string): Passo | null {
  for (const p of steps) {
    if (p.id === id) return p;
    if (p.tipo === "ramo") {
      const found = encontrarPasso(p.sim, id) ?? encontrarPasso(p.nao, id);
      if (found) return found;
    }
  }
  return null;
}


export function numerarPassos(steps: Passo[]): Map<string, number> {
  const map = new Map<string, number>();
  let n = 0;
  const visit = (list: Passo[]) => {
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

export function todosOsPassos(steps: Passo[]): Passo[] {
  return steps.flatMap((p) => (p.tipo === "ramo" ? [p, ...todosOsPassos(p.sim), ...todosOsPassos(p.nao)] : [p]));
}


export function haEmailAntes(steps: Passo[], id: string): boolean {
  const find = (list: Passo[], alreadySawEmail: boolean): boolean | null => {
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

export type ProblemaDoPasso =
  | "Remove the unavailable variables before activating."
  | "Enter the email subject."
  | "Write the email body."
  | "The wait must be at least 1 business day."
  | "Write the WhatsApp message."
  | "Give the task a title."
  | "The branch needs at least one step on one of the sides.";


export function validarPassos(steps: Passo[]): Map<string, ProblemaDoPasso[]> {
  const errors = new Map<string, ProblemaDoPasso[]>();
  for (const p of todosOsPassos(steps)) {
    const list: ProblemaDoPasso[] = [];
    if (p.tipo === "email") {
      if (!p.assunto.trim() && !p.mesmaConversa) list.push("Enter the email subject.");
      if (!p.corpo.trim()) list.push("Write the email body.");
      if (variaveisDesconhecidas(`${p.assunto}\n${p.corpo}`).length) list.push("Remove the unavailable variables before activating.");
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

export function eRamo(p: Passo): p is PassoRamo {
  return p.tipo === "ramo";
}
