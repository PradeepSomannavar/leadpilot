"use client";
/**
 * As cores das etiquetas da organização ativa, UMA leitura por tela
 * (issue #1271, fatia S6 da #852).
 */
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { apiClient } from "@/lib/api/client";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { chaveDaEtiqueta, coresDoVocabulario, type CoresPorEtiqueta } from "@/lib/tags/cor-da-etiqueta";

/**
 * A chave do cache, exportada para quem ESCREVE poder invalidar: a tela de Tags
 * salva a cor e precisa que os chips da mesma página repintem sem F5.
 */
export const CHAVE_DAS_CORES = "cores-das-etiquetas";

export function invalidarCoresDasEtiquetas(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: [CHAVE_DAS_CORES] });
}

const VAZIO: CoresPorEtiqueta = {};

const Ctx = createContext<CoresPorEtiqueta>(VAZIO);

export function ProvedorDeCoresDasEtiquetas({ children }: { children: ReactNode }) {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.orgId ?? null;
  const { data } = useQuery({
    queryKey: [CHAVE_DAS_CORES, orgId],
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<CoresPorEtiqueta> => {
      // A rota devolve a lista crua do vocabulário (`{tag, cor}`);
      const res = await apiClient.get<{ data: { tag: string; cor: string }[] }>(
        "/api/v1/tags/cores",
      );
      return coresDoVocabulario({ tags: res.data });
    },
  });
  const valor = useMemo(() => data ?? VAZIO, [data]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

/** O mapa inteiro — para quem desenha uma lista de opções (filtros). */
export function useCoresDasEtiquetas(): CoresPorEtiqueta {
  return useContext(Ctx);
}

/** A cor de UMA etiqueta, ou `null`. */
export function useCorDaEtiqueta(tag: string | null | undefined): string | null {
  const mapa = useCoresDasEtiquetas();
  if (!tag) return null;
  return mapa[chaveDaEtiqueta(tag)] ?? null;
}
