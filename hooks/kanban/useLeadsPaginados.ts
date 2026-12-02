"use client";
import { useQuery } from "@tanstack/react-query";

import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { apiClient } from "@/lib/api/client";
import { type FiltrosDaLista, paramsDosFiltrosDaLista } from "@/lib/kanban/filtros-da-lista";
import type { Lead } from "@/lib/types/leads";

export const LEADS_POR_PAGINA = 50;

export interface PaginaDeLeads {
  leads: Lead[];
  page: number;
  perPage: number;
  hasMore: boolean;
}

type RouteResponse = {
  data?: Lead[];
  meta?: {
    page?: number;
    per_page?: number;
    has_more?: boolean;
  };
};

export function chaveDosLeadsPaginados(
  pipelineId: string | null,
  page: number,
  filters: FiltrosDaLista = {},
) {
  return [...chaveDoQuadro(pipelineId), "lista", page, paramsDosFiltrosDaLista(filters)] as const;
}

export function useLeadsPaginados(
  pipelineId: string | null,
  page: number,
  filters: FiltrosDaLista = {},
  perPage: number = LEADS_POR_PAGINA,
) {
  const fromFilter = paramsDosFiltrosDaLista(filters);
  return useQuery({
    queryKey: chaveDosLeadsPaginados(pipelineId, page, filters),
    enabled: !!pipelineId,
    queryFn: async (): Promise<PaginaDeLeads> => {
      const res = await apiClient.get<RouteResponse>(
        `/api/v1/pipelines/${pipelineId}/leads?page=${page}&per_page=${perPage}` +
          (fromFilter ? `&${fromFilter}` : ""),
      );
      const leads = res?.data ?? [];
      const meta = res?.meta ?? {};
      return {
        leads,
        page: meta.page ?? page,
        perPage: meta.per_page ?? perPage,
        hasMore: meta.has_more ?? false,
      };
    },
  });
}
