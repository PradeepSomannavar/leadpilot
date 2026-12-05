import type { Lead } from "@/lib/types/leads";
import { localDateToday } from "@/lib/ai/pacing-knobs";
import { SEM_CATEGORIA } from "@/lib/leads/motivos-de-perda-do-funil";
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";
import { cardTemMarcador, cardTemTodasNaMesmaCaixa } from "@/lib/kanban/marcadores-do-card";
import {
  type ModoDeEtiqueta,
  marcadoresEscolhidos,
  modoDeEtiqueta,
} from "@/lib/inbox/marcador-da-conversa";


export const AGENT_OWNER_PREFIX = "agent:";

export function agentOwnerFilter(agentId: string): string {
  return `${AGENT_OWNER_PREFIX}${agentId}`;
}

export function parseAgentOwnerFilter(value: string | undefined): string | null {
  if (!value?.startsWith(AGENT_OWNER_PREFIX)) return null;
  return value.slice(AGENT_OWNER_PREFIX.length) || null;
}

export interface LeadFilters {
  /** userId | `agent:<uuid>` | "any" | "unassigned" */
  owner?: string | "any" | "unassigned";
  status?: "all" | "open" | "won" | "lost";

  tag?: string | readonly string[];

  tagMode?: ModoDeEtiqueta;
  search?: string;

  valueCentsMin?: number | null;
  valueCentsMax?: number | null;

  valueCurrency?: string | null;
  overdueOnly?: boolean;

  lostReason?: string;

  lostCategory?: string;
}


export function marcadoresDoFiltro(tag: LeadFilters["tag"]): string[] {
  if (tag == null) return [];
  const raw = typeof tag === "string" ? [tag] : tag;
  return marcadoresEscolhidos(raw);
}


export function primeiroMarcador(tag: LeadFilters["tag"]): string | undefined {
  return marcadoresDoFiltro(tag)[0];
}


export function filtersFromParams(
  sp: { get(key: string): string | null; getAll?: (key: string) => string[] },
): LeadFilters {
  const owner = sp.get("owner");
  const status = sp.get("status");


  const tags = typeof sp.getAll === "function" ? sp.getAll("tag") : [];
  const tag = tags.length > 0 ? tags : sp.get("tag") ?? undefined;
  const search = sp.get("q");
  const mode = sp.get("modo") ?? undefined;
  return {
    owner: owner ?? undefined,
    status:
      status === "open" || status === "won" || status === "lost" || status === "all"
        ? status
        : "all",
    tag: tag ?? undefined,


    ...(modoDeEtiqueta(mode) ? { tagMode: modoDeEtiqueta(mode) } : {}),
    search: search ?? undefined,
    overdueOnly: sp.get("overdue") === "1" || undefined,
    lostReason: sp.get("motivo") ?? undefined,
    lostCategory: sp.get("categoria") ?? undefined,
  };
}

export function filtersToParams(f: LeadFilters): string {
  const p = new URLSearchParams();
  if (f.owner && f.owner !== "any") p.set("owner", f.owner);
  if (f.status && f.status !== "all") p.set("status", f.status);


  for (const marker of marcadoresDoFiltro(f.tag)) p.append("tag", marker);
  if (f.tagMode === "ou") p.set("modo", "ou");
  if (f.search?.trim()) p.set("q", f.search.trim());
  if (f.overdueOnly) p.set("overdue", "1");
  if (f.lostReason) p.set("motivo", f.lostReason);
  if (f.lostCategory) p.set("categoria", f.lostCategory);
  return p.toString();
}


export interface ContextoDosFiltros {
  categoriaDo?: (reason: string) => string | undefined;
}

export function applyFilters(
  leads: Lead[],
  f: LeadFilters,
  context?: ContextoDosFiltros,
): Lead[] {


  const today = localDateToday();


  const search = termoSemAcento(f.search?.trim() ?? "");


  const searchOfPhone = /^[\d\s()+.-]+$/.test(search) ? search.replace(/\D/g, "") : "";


  const markers = marcadoresDoFiltro(f.tag);


  const passesMarker = (lead: Lead): boolean => {
    if (markers.length === 0) return true;
    if (f.tagMode === "ou") return markers.some((m) => cardTemMarcador(lead, m));
    return cardTemTodasNaMesmaCaixa(lead, markers);
  };

  return leads.filter((l) => {

    if (
      f.owner === "unassigned" &&
      (l.owner_user_id !== null || l.owner_agent_id !== null)
    )
      return false;
    if (f.owner && f.owner !== "any" && f.owner !== "unassigned") {
      const agentId = parseAgentOwnerFilter(f.owner);
      if (agentId) {
        if (l.owner_agent_id !== agentId) return false;
      } else if (l.owner_user_id !== f.owner) {
        return false;
      }
    }
    if (f.status && f.status !== "all" && l.status !== f.status) return false;


    if ((f.lostReason || f.lostCategory) && l.status !== "lost") return false;
    if (f.lostReason && l.lost_reason !== f.lostReason) return false;
    if (f.lostCategory) {
      const reason = l.lost_reason?.trim() ?? "";
      const category = reason ? context?.categoriaDo?.(reason) : undefined;

      if (f.lostCategory === SEM_CATEGORIA) {


        if (!reason || category) return false;
      } else if (category !== f.lostCategory) return false;
    }


    if (!passesMarker(l)) return false;
    if (
      search &&
      !termoSemAcento(`${l.title} ${l.description ?? ""} ${l.contact_phone ?? ""}`).includes(search) &&
      !(searchOfPhone && (l.contact_phone ?? "").replace(/\D/g, "").includes(searchOfPhone))
    )
      return false;

    if (typeof f.valueCentsMin === "number" || typeof f.valueCentsMax === "number") {
      const currencyOfLimit = f.valueCurrency ?? null;
      const currencyOfLead = l.currency ?? currencyOfLimit;
      if (currencyOfLimit === null || currencyOfLead !== currencyOfLimit) return false;
      const value = l.value_cents ?? 0;
      if (typeof f.valueCentsMin === "number" && value < f.valueCentsMin) return false;
      if (typeof f.valueCentsMax === "number" && value > f.valueCentsMax) return false;
    }
    if (f.overdueOnly) {
      if (l.status !== "open") return false;
      if (!l.expected_close_date || l.expected_close_date >= today) return false;
    }
    return true;
  });
}
