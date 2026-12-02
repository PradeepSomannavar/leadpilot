"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import type { AvailabilitySchedule, RoutingConfig } from "@/lib/schemas/routing";

export interface AttendantAvailability {
  user_id: string;
  role: string | null;
  name: string | null;
  email: string | null;
  is_available: boolean;
  capacity: number | null;
  schedule: AvailabilitySchedule;
  updated_at: string | null;
  current_load: number;
  last_heartbeat_at: string | null;
  present: boolean;
  sector_ids: string[];
}

export const ATTENDANTS_KEY = ["team", "attendants"] as const;
const ROUTING_KEY = ["settings", "routing"] as const;

export function useAttendants(enabled = true) {
  return useQuery({
    queryKey: ATTENDANTS_KEY,
    enabled: enabled,
    queryFn: async () =>
      apiClient.get<{ data: AttendantAvailability[] }>("/api/v1/attendants/availability"),
    staleTime: 15_000,
  });
}

export interface AvailabilityUpdate {
  is_available?: boolean;
  capacity?: number;
  schedule?: AvailabilitySchedule;
}

export function useUpdateAvailability() {
  const qc = useQueryClient();
  const t = useT();
  return useMutation({
    mutationFn: async ({ userId, patch }: { userId: string; patch: AvailabilityUpdate }) =>
      apiClient.patch<{ data: AttendantAvailability }>(
        `/api/v1/attendants/availability/${userId}`,
        patch,
      ),
    onError: (err) => showApiError(err),
    onSuccess: () => {
      toast.success(t("Agent updated."));
      qc.invalidateQueries({ queryKey: ATTENDANTS_KEY });
    },
  });
}

export function useRoutingConfig() {
  return useQuery({
    queryKey: ROUTING_KEY,
    queryFn: async () => apiClient.get<{ data: RoutingConfig }>("/api/v1/settings/routing"),
    staleTime: 30_000,
  });
}

export function useUpdateRouting() {
  const qc = useQueryClient();
  const t = useT();
  return useMutation({
    mutationFn: async (config: RoutingConfig) =>
      apiClient.patch<{ data: RoutingConfig }>("/api/v1/settings/routing", config),
    onError: (err) => showApiError(err),
    onSuccess: () => {
      toast.success(t("Routing updated."));
      qc.invalidateQueries({ queryKey: ROUTING_KEY });
    },
  });
}
