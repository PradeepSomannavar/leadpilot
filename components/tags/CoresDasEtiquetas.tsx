"use client";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { apiClient } from "@/lib/api/client";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { chaveDaEtiqueta, coresDoVocabulario, type CoresPorEtiqueta } from "@/lib/tags/cor-da-etiqueta";

export const CHAVE_DAS_CORES = "cores-das-etiquetas";

export function invalidarCoresDasEtiquetas(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: [CHAVE_DAS_CORES] });
}

const EMPTY: CoresPorEtiqueta = {};

const Ctx = createContext<CoresPorEtiqueta>(EMPTY);

export function ProvedorDeCoresDasEtiquetas({ children }: { children: ReactNode }) {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.orgId ?? null;
  const { data } = useQuery({
    queryKey: [CHAVE_DAS_CORES, orgId],
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<CoresPorEtiqueta> => {
      const res = await apiClient.get<{ data: { tag: string; cor: string }[] }>(
        "/api/v1/tags/cores",
      );
      return coresDoVocabulario({ tags: res.data });
    },
  });
  const valueLocal = useMemo(() => data ?? EMPTY, [data]);
  return <Ctx.Provider value={valueLocal}>{children}</Ctx.Provider>;
}

export function useCoresDasEtiquetas(): CoresPorEtiqueta {
  return useContext(Ctx);
}

export function useCorDaEtiqueta(tag: string | null | undefined): string | null {
  const map = useCoresDasEtiquetas();
  if (!tag) return null;
  return map[chaveDaEtiqueta(tag)] ?? null;
}
