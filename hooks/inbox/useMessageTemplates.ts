"use client";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { GrupoDeRespostas } from "@/lib/templates/grupos";
import type { MidiaDeTemplate } from "@/lib/templates/midias";

export type { GrupoDeRespostas };

export interface MessageTemplate {
  id: string;
  title: string;
  body: string;
  shortcut: string | null;
  owner_user_id: string | null;
  midias?: MidiaDeTemplate[] | null;
  mostrar_na_barra?: boolean | null;
  ordem?: number;
  grupo_id?: string | null;
}

export const CHAVE_DOS_TEMPLATES = ["message-templates"] as const;

export const CHAVE_DOS_GRUPOS = ["message-template-groups"] as const;

export function useMessageTemplates() {
  const canQuery = usePermission("message-templates.view");
  return useQuery({
    enabled: canQuery,
    queryKey: CHAVE_DOS_TEMPLATES,
    queryFn: async () => apiClient.get<{ data: MessageTemplate[] }>("/api/v1/message-templates"),
    staleTime: 60_000,
    select: (res) => res.data,
  });
}

export function useMoverTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, depoisDe: afterCursor }: { id: string; depoisDe: string | null }) =>
      apiClient.put<{ data: MessageTemplate }>(`/api/v1/message-templates/${id}/ordem`, {
        depois_de: afterCursor,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: CHAVE_DOS_TEMPLATES }),
  });
}

export function useGruposDeRespostas() {
  const canQuery = usePermission("message-templates.view");
  return useQuery({
    enabled: canQuery,
    queryKey: CHAVE_DOS_GRUPOS,
    queryFn: async () =>
      apiClient.get<{ data: GrupoDeRespostas[] }>("/api/v1/message-template-groups"),
    staleTime: 60_000,
    select: (res) => res.data,
  });
}

export function useMoverGrupo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, depoisDe: afterCursor }: { id: string; depoisDe: string | null }) =>
      apiClient.put<{ data: GrupoDeRespostas }>(`/api/v1/message-template-groups/${id}/ordem`, {
        depois_de: afterCursor,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: CHAVE_DOS_GRUPOS }),
  });
}
