"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { InstanciaDeReceita } from "@/lib/external-db/receitas/tipos";

export interface ConnectionRecipes {
  receitas: InstanciaDeReceita[];
}

interface RecipesResponse {
  data: ConnectionRecipes;
}

export const recipesQueryKey = (connectionId: string) =>
  ["external-db", "connections", connectionId, "receitas"] as const;

export function useConnectionRecipes(connectionId: string) {
  return useQuery({
    queryKey: recipesQueryKey(connectionId),
    queryFn: async () => {
      try {
        const res = await apiClient.get<RecipesResponse>(
          `/api/v1/external-db/connections/${connectionId}/recipes`,
        );
        return res.data;
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}

export async function saveRecipes(
  connectionId: string,
  recipes: InstanciaDeReceita[],
): Promise<ConnectionRecipes> {
  const res = await apiClient.put<RecipesResponse>(
    `/api/v1/external-db/connections/${connectionId}/recipes`,
    { receitas: recipes },
  );
  return res.data;
}

interface PreviewResponse {
  data: {
    instancia: { id: string; receita: string; rotulo: string };
    colunas: string[];
    linhas: Record<string, unknown>[];
    linhas_devolvidas: number;
    truncado?: boolean;
  };
}

export async function previewRecipe(
  connectionId: string,
  instance_id: string,
  search: unknown,
): Promise<PreviewResponse["data"]> {
  const res = await apiClient.post<PreviewResponse>(
    `/api/v1/external-db/connections/${connectionId}/recipes/preview`,
    { instancia_id: instance_id, busca: search },
  );
  return res.data;
}
