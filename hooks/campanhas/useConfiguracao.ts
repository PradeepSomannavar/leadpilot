"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { CampaignConfig } from "@/lib/campanhas/configuracao";

export interface SavedText {
  id: string;
  name: string;
  body: string;
  created_at: string;
}

export interface Exclusion {
  id: string;
  contact_id: string | null;
  address_tail: string | null;
  reason: string | null;
  source: string;
  created_at: string;
}

export function useCampaignConfig() {
  return useQuery({
    queryKey: ["campanhas-configuracao"],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { configuracao: CampaignConfig; padrao: CampaignConfig } }>(
          "/api/v1/settings/campanhas",
        )
      ).data,
  });
}

export function useSaveConfiguration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CampaignConfig) =>
      await apiClient.patch("/api/v1/settings/campanhas", body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campanhas-configuracao"] }),
    onError: (err) => showApiError(err),
  });
}

export function useSavedTexts() {
  return useQuery({
    queryKey: ["campanhas-textos"],
    queryFn: async () => (await apiClient.get<{ data: SavedText[] }>("/api/v1/campaign-templates")).data,
  });
}

export function useSaveText() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { name: string; body: string }) =>
      await apiClient.post("/api/v1/campaign-templates", body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campanhas-textos"] }),
    onError: (err) => showApiError(err),
  });
}

export function useDeleteText() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => await apiClient.delete(`/api/v1/campaign-templates/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campanhas-textos"] }),
    onError: (err) => showApiError(err),
  });
}

export function useExclusions() {
  return useQuery({
    queryKey: ["campanhas-exclusoes"],
    queryFn: async () =>
      (await apiClient.get<{ data: Exclusion[] }>("/api/v1/campaign-suppressions")).data,
  });
}

export function useExcludeNumber() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { address: string; reason?: string | null }) =>
      await apiClient.post("/api/v1/campaign-suppressions", body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campanhas-exclusoes"] }),
    onError: (err) => showApiError(err),
  });
}

export function useRemoveFromExclusions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => await apiClient.delete(`/api/v1/campaign-suppressions/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campanhas-exclusoes"] }),
    onError: (err) => showApiError(err),
  });
}
