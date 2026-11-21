"use client";
/** A PÁGINA DA LISTA DO FUNIL (#3172, fatia 1). */
import { useQuery } from "@tanstack/react-query";

import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { apiClient } from "@/lib/api/client";
import { type FiltrosDaLista, paramsDosFiltrosDaLista } from "@/lib/kanban/filtros-da-lista";
import type { Lead } from "@/lib/types/leads";

/** O tamanho de página padrão — o mesmo que a rota usa quando não vem `per_page`. */
export const LEADS_POR_PAGINA = 50;

export interface PaginaDeLeads {
  leads: Lead[];
  page: number;
  perPage: number;
  hasMore: boolean;
}

/** O envelope da rota, com tudo opcional: o hook é quem decide o que fazer sem ele. */
type RespostaDaRota = {
  data?: Lead[];
  meta?: {
    page?: number;
    per_page?: number;
    has_more?: boolean;
  };
};

/** A chave de cache POR PÁGINA — e exportada. */
export function chaveDosLeadsPaginados(
  pipelineId: string | null,
  pagina: number,
  filtros: FiltrosDaLista = {},
) {
  return [...chaveDoQuadro(pipelineId), "lista", pagina, paramsDosFiltrosDaLista(filtros)] as const;
}

export function useLeadsPaginados(
  pipelineId: string | null,
  pagina: number,
  filtros: FiltrosDaLista = {},
  porPagina: number = LEADS_POR_PAGINA,
) {
  const doFiltro = paramsDosFiltrosDaLista(filtros);
  return useQuery({
    queryKey: chaveDosLeadsPaginados(pipelineId, pagina, filtros),
    enabled: !!pipelineId,
    queryFn: async (): Promise<PaginaDeLeads> => {
      const res = await apiClient.get<RespostaDaRota>(
        `/api/v1/pipelines/${pipelineId}/leads?page=${pagina}&per_page=${porPagina}` +
          (doFiltro ? `&${doFiltro}` : ""),
      );
      const leads = res?.data ?? [];
      const meta = res?.meta ?? {};
      return {
        leads,
        page: meta.page ?? pagina,
        perPage: meta.per_page ?? porPagina,
        hasMore: meta.has_more ?? false,
      };
    },
  });
}
