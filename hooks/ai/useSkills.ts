"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { ApiError, type ApiErrorBody } from "@/lib/api/types";
import { randomId } from "@/lib/random-id";

export interface ComparativoSkill {
  descricao_mudou: boolean;
  matcher_mudou: boolean;
  any_adicionadas: string[];
  any_removidas: string[];
  tags_adicionadas: string[];
  tags_removidas: string[];
  corpo_mudou: boolean;
  linhas_adicionadas: number;
  linhas_removidas: number;
  mudou_em: Array<"descricao" | "matcher" | "corpo">;
  resumo: string;
}

export interface InstalledSkill {
  name: string;
  description: string;
  version_id: string;
  source: "manual" | "catalog";
  versao_nova_catalogo: boolean;
  comparativo: ComparativoSkill | null;
  updated_at: string;
}
export interface CatalogSkill {
  name: string;
  description: string;
}
export interface SkillsState {
  installed: InstalledSkill[];
  catalog: CatalogSkill[];
  agentes_com_lista_propria: Array<{ id: string; name: string; skill_names: string[] }>;
}

export interface SkillMatcher {
  any_keywords?: string[];
  probe_keywords?: string[];
  any_tags?: string[];
}

export interface SkillComCorpo {
  name: string;
  description: string;
  body: string;
  matcher: SkillMatcher;
  version_id: string;
  updated_at?: string;
  tem_arquivos_do_pacote?: boolean;
  arquivos_do_pacote?: string[];
}

export interface SalvarSkillBody {
  description: string;
  body: string;
  matcher: SkillMatcher;
}

const KEY = ["skills"];

export function useSkills(initial?: SkillsState) {
  return useQuery({
    queryKey: KEY,
    ...(initial !== undefined ? { initialData: initial } : {}),
    queryFn: () => apiClient.get<{ data: SkillsState }>("/api/v1/ai/skills").then((r) => r.data),
  });
}

export function useSkill(name: string | null) {
  return useQuery({
    queryKey: ["skills", "detail", name],
    enabled: name !== null,
    queryFn: () =>
      apiClient
        .get<{ data: SkillComCorpo }>(`/api/v1/ai/skills/${encodeURIComponent(name ?? "")}`)
        .then((r) => r.data),
  });
}

export interface SkillVersionResumo {
  id: string;
  created_at: string;
  forked_from_version_id: string | null;
  atual: boolean;
}

export function useSkillVersions(name: string | null) {
  return useQuery({
    queryKey: ["skills", "versions", name],
    enabled: name !== null,
    queryFn: () =>
      apiClient
        .get<{ data: { versions: SkillVersionResumo[] } }>(
          `/api/v1/ai/skills/${encodeURIComponent(name ?? "")}/versions`,
        )
        .then((r) => r.data.versions),
  });
}

export function useRestaurarSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, versionId }: { name: string; versionId: string }) =>
      apiClient.post<{ data: { name: string; version_id: string } }>(
        `/api/v1/ai/skills/${encodeURIComponent(name)}/restore`,
        { version_id: versionId },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ["skills", "versions"] });
      void qc.invalidateQueries({ queryKey: ["skills", "detail"] });
    },
  });
}

export function useSalvarSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, body }: { name: string; body: SalvarSkillBody }) =>
      apiClient.put<{ data: { name: string; version_id: string } }>(
        `/api/v1/ai/skills/${encodeURIComponent(name)}`,
        body,
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useInstallSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiClient.post<{ data: { version_id: string } }>(`/api/v1/ai/skills/${encodeURIComponent(name)}/install`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useUninstallSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiClient.delete<{ data: { name: string } }>(`/api/v1/ai/skills/${encodeURIComponent(name)}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useImportSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/ai/skills/import", {
        method: "POST",
        headers: { "Idempotency-Key": randomId() },
        body: form,
        credentials: "same-origin",
      });
      const text = await res.text();
      const parsed = text ? JSON.parse(text) : null;
      if (!res.ok) {
        const errBody = parsed as ApiErrorBody | null;
        const e = errBody?.error;
        throw new ApiError(
          res.status,
          e?.code ?? "unknown_error",
          e?.details,
          e?.request_id ?? randomId(),
          e?.message,
        );
      }
      return parsed as { data: { name: string; version_id: string } };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
