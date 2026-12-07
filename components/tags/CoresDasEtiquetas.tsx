"use client";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { apiClient } from "@/lib/api/client";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { tagKey, vocabularyColors, type ColorsByTag } from "@/lib/tags/cor-da-etiqueta";

export const COLORS_KEY = "cores-das-etiquetas";

export function invalidateTagColors(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: [COLORS_KEY] });
}

const EMPTY: ColorsByTag = {};

const Ctx = createContext<ColorsByTag>(EMPTY);

export function TagColorsProvider({ children }: { children: ReactNode }) {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.orgId ?? null;
  const { data } = useQuery({
    queryKey: [COLORS_KEY, orgId],
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<ColorsByTag> => {
      const res = await apiClient.get<{ data: { tag: string; cor: string }[] }>(
        "/api/v1/tags/cores",
      );
      return vocabularyColors({ tags: res.data });
    },
  });
  const valueLocal = useMemo(() => data ?? EMPTY, [data]);
  return <Ctx.Provider value={valueLocal}>{children}</Ctx.Provider>;
}

export function useTagColors(): ColorsByTag {
  return useContext(Ctx);
}

export function useTagColor(tag: string | null | undefined): string | null {
  const map = useTagColors();
  if (!tag) return null;
  return map[tagKey(tag)] ?? null;
}
