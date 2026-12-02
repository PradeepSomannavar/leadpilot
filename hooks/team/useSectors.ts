"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import type { AvailabilitySchedule } from "@/lib/schemas/routing";
import { ATTENDANTS_KEY, type AttendantAvailability } from "@/hooks/team/useAttendants";

export interface Sector {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  member_count: number;
  color: string | null;
  schedule: AvailabilitySchedule;
}

const SECTORS_KEY = ["team", "sectors"] as const;

export function useSectors(enabled = true) {
  return useQuery({
    queryKey: SECTORS_KEY,
    enabled: enabled,
    queryFn: async () => apiClient.get<{ data: Sector[] }>("/api/v1/attendants/sectors"),
    staleTime: 30_000,
  });
}

function useInvalidateSectors() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: SECTORS_KEY });
    qc.invalidateQueries({ queryKey: ATTENDANTS_KEY });
  };
}

export function useCreateSector() {
  const t = useT();
  const invalidate = useInvalidateSectors();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      description: string | null;
      schedule?: AvailabilitySchedule;
    }) =>
      apiClient.post<{ data: Sector }>("/api/v1/attendants/sectors", input),
    onError: (err) => showApiError(err),
    onSuccess: () => {
      toast.success(t("Sector created."));
      invalidate();
    },
  });
}

export function useUpdateSector() {
  const t = useT();
  const invalidate = useInvalidateSectors();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: {
        name?: string;
        description?: string | null;
        schedule?: AvailabilitySchedule;
        color?: string | null;
      };
    }) =>
      apiClient.patch<{ data: Sector }>(`/api/v1/attendants/sectors/${id}`, patch),
    onError: (err) => showApiError(err),
    onSuccess: () => {
      toast.success(t("Sector updated."));
      invalidate();
    },
  });
}

export function useDeleteSector() {
  const t = useT();
  const invalidate = useInvalidateSectors();
  return useMutation({
    mutationFn: async (id: string) =>
      apiClient.delete<{ data: { id: string; deleted: boolean } }>(`/api/v1/attendants/sectors/${id}`),
    onError: (err) => showApiError(err),
    onSuccess: () => {
      toast.success(t("Sector deleted."));
      invalidate();
    },
  });
}

export function useAssignSector() {
  const t = useT();
  const qc = useQueryClient();
  const invalidate = useInvalidateSectors();
  return useMutation({
    mutationFn: async ({ userId, sectorIds }: { userId: string; sectorIds: string[] }) =>
      apiClient.put<{ data: { user_id: string; sector_ids: string[] } }>(
        `/api/v1/attendants/sector/${userId}`,
        { sector_ids: sectorIds },
      ),
    onError: (err) => showApiError(err),
    onSuccess: (res) => {
      toast.success(t("Attendant's sector updated."));
      qc.setQueryData<{ data: AttendantAvailability[] }>(ATTENDANTS_KEY, (old) =>
        old
          ? {
              ...old,
              data: old.data.map((a) =>
                a.user_id === res.data.user_id ? { ...a, sector_ids: res.data.sector_ids } : a,
              ),
            }
          : old,
      );
      invalidate();
    },
  });
}
