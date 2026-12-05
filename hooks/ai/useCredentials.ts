"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { CONVERSATION_PROVIDERS, ProviderWithKey } from "@/lib/ai/pontos/provedores";
import type { SERVICE_PROVIDERS } from "@/lib/ai/pontos/provedores-de-servico";

export type Provider = (typeof CONVERSATION_PROVIDERS)[number]["id"];

export type ServiceProvider = (typeof SERVICE_PROVIDERS)[number]["id"];

export interface CredentialRow {
  id: string;
  organization_id: string;
  provider: ProviderWithKey | ServiceProvider;
  label: string;
  api_key_last4: string;
  validated_at: string | null;
  validation_error: string | null;
  models_available: string[] | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface ListResponse {
  data: CredentialRow[];
}

export const credentialsListQueryKey = ["ai", "credentials", "list"] as const;

export function useCredentialsList(opts?: { initialData?: CredentialRow[] }) {
  return useQuery({
    queryKey: credentialsListQueryKey,
    queryFn: async () => {
      try {
        const res = await apiClient.get<ListResponse>("/api/v1/ai/credentials");
        return res.data;
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    initialData: opts?.initialData,
    refetchInterval: (query) =>
      query.state.data?.some((c) => credentialStatus(c) === "validating") ? 5_000 : false,
  });
}

export const JANELA_DE_VALIDACAO_MS = 2 * 60_000;

export type CredentialStatus = "validated" | "validating" | "unvalidated" | "invalid" | "inactive";

export function credentialStatus(row: CredentialRow, now: number = Date.now()): CredentialStatus {
  if (!row.is_active) return "inactive";
  if (row.validation_error) return "invalid";
  if (row.validated_at) return "validated";
  if (now - Date.parse(row.created_at) > JANELA_DE_VALIDACAO_MS) return "unvalidated";
  return "validating";
}
