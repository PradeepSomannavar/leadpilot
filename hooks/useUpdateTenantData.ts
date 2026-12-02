"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useRouter } from "next/navigation";

import { apiClient } from "@/lib/api/client";
import type { TenantInput } from "@/lib/schemas/settings";

export function useUpdateTenantData(id: string) {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useCallback(
    async (data: TenantInput): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        await apiClient.patch(`/api/v1/admin/tenants/${id}`, data);
        void queryClient.invalidateQueries({ queryKey: ["admin", "tenant", id] });
        void queryClient.invalidateQueries({ queryKey: ["admin", "tenants"] });
        router.refresh();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    [id, queryClient, router],
  );
}
