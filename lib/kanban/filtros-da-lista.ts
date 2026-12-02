import { z } from "zod";

import { AGENT_OWNER_PREFIX, type LeadFilters, marcadoresDoFiltro } from "@/lib/kanban/filters";



export interface FiltrosDaLista {
  owner?: string;

  status?: "open" | "won" | "lost";
}


export function filtrosDaLista(f: LeadFilters): FiltrosDaLista {
  const out: FiltrosDaLista = {};
  if (f.owner && f.owner !== "any") out.owner = f.owner;
  if (f.status && f.status !== "all") out.status = f.status;
  return out;
}


export function paramsDosFiltrosDaLista(f: FiltrosDaLista): string {
  const p = new URLSearchParams();
  if (f.owner) p.set("owner", f.owner);
  if (f.status) p.set("status", f.status);
  return p.toString();
}


export type FiltroForaDaLista = "busca" | "etiqueta" | "atrasados" | "motivo" | "categoria";


export function filtrosForaDaLista(f: LeadFilters): FiltroForaDaLista[] {
  const outside: FiltroForaDaLista[] = [];
  if (f.search?.trim()) outside.push("busca");
  if (marcadoresDoFiltro(f.tag).length > 0) outside.push("etiqueta");
  if (f.overdueOnly) outside.push("atrasados");
  if (f.lostReason) outside.push("motivo");
  if (f.lostCategory) outside.push("categoria");
  return outside;
}


export type DonoDoFiltro =
  | { coluna: "owner_user_id" | "owner_agent_id"; id: string }
  | "ninguem";

export function donoDoFiltro(owner: string): DonoDoFiltro {
  if (owner === "unassigned") return "ninguem";
  if (owner.startsWith(AGENT_OWNER_PREFIX)) {
    return { coluna: "owner_agent_id", id: owner.slice(AGENT_OWNER_PREFIX.length) };
  }
  return { coluna: "owner_user_id", id: owner };
}

const uuid = z.string().uuid();


export function lerFiltrosDaLista(
  sp: URLSearchParams,
): { ok: true; filtros: FiltrosDaLista } | { ok: false; campo: "owner" | "status" } {
  const filters: FiltrosDaLista = {};

  const owner = sp.get("owner")?.trim();
  if (owner && owner !== "any") {
    const agent = owner.startsWith(AGENT_OWNER_PREFIX)
      ? owner.slice(AGENT_OWNER_PREFIX.length)
      : null;
    const valid =
      owner === "unassigned" ||
      (agent !== null ? uuid.safeParse(agent).success : uuid.safeParse(owner).success);
    if (!valid) return { ok: false, campo: "owner" };
    filters.owner = owner;
  }

  const status = sp.get("status")?.trim();
  if (status && status !== "all") {
    if (status !== "open" && status !== "won" && status !== "lost") {
      return { ok: false, campo: "status" };
    }
    filters.status = status;
  }

  return { ok: true, filtros: filters };
}
