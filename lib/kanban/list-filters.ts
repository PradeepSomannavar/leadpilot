import { z } from "zod";

import { AGENT_OWNER_PREFIX, type LeadFilters, filterMarkers } from "@/lib/kanban/filters";



export interface ListFilters {
  owner?: string;

  status?: "open" | "won" | "lost";
}


export function listFilters(f: LeadFilters): ListFilters {
  const out: ListFilters = {};
  if (f.owner && f.owner !== "any") out.owner = f.owner;
  if (f.status && f.status !== "all") out.status = f.status;
  return out;
}


export function listFilterParams(f: ListFilters): string {
  const p = new URLSearchParams();
  if (f.owner) p.set("owner", f.owner);
  if (f.status) p.set("status", f.status);
  return p.toString();
}


export type OffListFilter = "busca" | "etiqueta" | "atrasados" | "motivo" | "categoria";


export function offListFilters(f: LeadFilters): OffListFilter[] {
  const outside: OffListFilter[] = [];
  if (f.search?.trim()) outside.push("busca");
  if (filterMarkers(f.tag).length > 0) outside.push("etiqueta");
  if (f.overdueOnly) outside.push("atrasados");
  if (f.lostReason) outside.push("motivo");
  if (f.lostCategory) outside.push("categoria");
  return outside;
}


export type FilterOwner =
  | { coluna: "owner_user_id" | "owner_agent_id"; id: string }
  | "ninguem";

export function filterOwner(owner: string): FilterOwner {
  if (owner === "unassigned") return "ninguem";
  if (owner.startsWith(AGENT_OWNER_PREFIX)) {
    return { coluna: "owner_agent_id", id: owner.slice(AGENT_OWNER_PREFIX.length) };
  }
  return { coluna: "owner_user_id", id: owner };
}

const uuid = z.string().uuid();


export function readListFilters(
  sp: URLSearchParams,
): { ok: true; filtros: ListFilters } | { ok: false; campo: "owner" | "status" } {
  const filters: ListFilters = {};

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
