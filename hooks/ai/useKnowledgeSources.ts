"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import type { EstadoDaChave } from "@/components/ai/ChaveDeConhecimento";

export interface SourceRow {
  id: string;
  agent_id: string | null;
  organization_id: string;
  source_type: string;
  name: string;
  status: "ready" | "archived" | "failed" | "building" | string | null;
  last_index_status:
    | "success"
    | "failed"
    | "partial"
    | "indexando"
    | "sem_credencial"
    | null;
  last_index_error: string | null;
  last_indexed_at: string | null;
  chunks_count: number;
  is_active: boolean;
  source_metadata: Record<string, unknown>;
  active_kb_version_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ListResponse {
  data: SourceRow[];
}

export const sourcesQueryKey = () => ["ai", "knowledge", "sources"] as const;
export const chaveQueryKey = () => ["ai", "knowledge", "chave"] as const;

export function useKnowledgeSources(opts?: { initialData?: SourceRow[] }) {
  return useQuery({
    queryKey: sourcesQueryKey(),
    queryFn: async () => {
      try {
        const res = await apiClient.get<ListResponse>("/api/v1/ai/knowledge/sources");
        return res.data ?? [];
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    ...(opts?.initialData ? { initialData: opts.initialData } : {}),
  });
}

export function useEstadoDaChave(initial?: EstadoDaChave) {
  return useQuery({
    queryKey: chaveQueryKey(),
    queryFn: async () => {
      const res = await apiClient.get<{ data: EstadoDaChave }>("/api/v1/ai/knowledge/chave");
      return res.data;
    },
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d) return false;
      const awaitingValidation = !d.pode_indexar && d.credenciais_embedding.length > 0;
      return awaitingValidation ? 2_000 : false;
    },
    ...(initial ? { initialData: initial } : {}),
  });
}

export function useReindexSource() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["ai", "knowledge", "sources", "reindex"],
    mutationFn: async (id: string) => {
      const res = await apiClient.post<{ data: { id: string; queued: true } }>(
        `/api/v1/ai/knowledge/sources/${id}/reindex`,
        {},
      );
      return res.data;
    },
    onSuccess: () => {
      toast.success(t("I'll prepare this material again — it takes a few moments."));
    },
    onError: (err) => showApiError(err),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: sourcesQueryKey() });
    },
  });
}

export function useReindexAll() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["ai", "knowledge", "sources", "reindex-all"],
    mutationFn: async () => {
      const res = await apiClient.post<{
        data: { total: number; prioridade1: number; prioridade2: number; emitidos: number };
      }>("/api/v1/ai/knowledge/reindex-all", {});
      return res.data;
    },
    onSuccess: (r) => {
      toast.success(
        r.total === 0
          ? t("There's no material to reindex.")
          : t("I'll prepare what's missing and what changed; material with no changes is skipped."),
      );
    },
    onError: (err) => showApiError(err),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: sourcesQueryKey() });
    },
  });
}

export function useArquivarSource() {
  const t = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["ai", "knowledge", "sources", "arquivar"],
    mutationFn: async (id: string) => {
      await apiClient.delete(`/api/v1/ai/knowledge/sources/${id}`);
      return id;
    },
    onSuccess: () => {
      toast.success(t("Material archived. The agent stops consulting it."));
    },
    onError: (err) => showApiError(err),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: sourcesQueryKey() });
    },
  });
}
