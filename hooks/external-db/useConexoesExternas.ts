"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { IdentifierType } from "@/lib/external-db/schemas";

export interface ExternalConnectionRow {
  id: string;
  organization_id: string;
  label: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  ssl_mode: string;
  enabled: boolean;
  max_rows: number;
  max_filters: number;
  max_response_bytes: number;
  customer_key_column: string | null;
  customer_key_kind: IdentifierType | null;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_test_error: string | null;
  source_mode: "all" | "list";
  sources_count: number;
  db_type: "postgres" | "mysql";
  last_test_aviso: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface ListResponse {
  data: ExternalConnectionRow[];
}

interface OneResponse {
  data: ExternalConnectionRow;
}

export const externalConnectionsQueryKey = ["external-db", "connections", "list"] as const;

export function useExternalConnections(opts?: { initialData?: ExternalConnectionRow[] }) {
  return useQuery({
    queryKey: externalConnectionsQueryKey,
    queryFn: async () => {
      try {
        const res = await apiClient.get<ListResponse>("/api/v1/external-db/connections");
        return res.data;
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    initialData: opts?.initialData,
  });
}

export interface ConnectionInput {
  label: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  password: string;
  ssl_mode: string;
  enabled: boolean;
  max_rows: number;
  max_filters: number;
  max_response_bytes: number;
  customer_key_column: string | null;
  customer_key_kind: IdentifierType | null;
  db_type?: "postgres" | "mysql";
}

export type ConnectionPatch = Partial<Omit<ConnectionInput, "password">> & {
  password?: string;
};

export async function createConnection(input: ConnectionInput): Promise<ExternalConnectionRow> {
  const res = await apiClient.post<OneResponse>("/api/v1/external-db/connections", input);
  return res.data;
}

export async function updateConnection(
  id: string,
  patch: ConnectionPatch,
): Promise<ExternalConnectionRow> {
  const res = await apiClient.patch<OneResponse>(`/api/v1/external-db/connections/${id}`, patch);
  return res.data;
}

export async function removeConnection(id: string): Promise<void> {
  await apiClient.delete<unknown>(`/api/v1/external-db/connections/${id}`);
}

export interface ConnectionTestResult {
  ok: boolean;
  erro?: string;
  testado_em?: string;
  aviso?: string;
}

export async function testConnection(id: string): Promise<ConnectionTestResult> {
  const res = await apiClient.post<{ data: ConnectionTestResult }>(
    `/api/v1/external-db/connections/${id}/test`,
    {},
  );
  return res.data;
}
