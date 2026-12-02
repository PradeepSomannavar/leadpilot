"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { EstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { MotivoDoTeste } from "@/lib/escalacao/aviso-de-teste";
import type { GrupoDoNumero } from "@/lib/grupos/servico";

export const CHAVE_DO_AVISO_DE_AGENDAMENTO = ["agenda-aviso-de-agendamento"] as const;

export interface ResultadoDoTesteDeAgendamento {
  enviado: boolean;
  destinoMascarado?: string;
  codigo?: MotivoDoTeste;
  liberaEm?: string;
  grupo: { enviado: boolean; codigo?: MotivoDoTeste; liberaEm?: string } | null;
}

export function useAvisoDeAgendamento() {
  return useQuery({
    queryKey: CHAVE_DO_AVISO_DE_AGENDAMENTO,
    retry: (attempts, error) => {
      const status = error instanceof ApiError ? error.status : null;
      if (status !== null && status >= 400 && status < 500) return false;
      return attempts < 2;
    },
    retryDelay: (attempt) => 800 * (attempt + 1),
    queryFn: () =>
      apiClient
        .get<{ data: EstadoDaTelaDoAvisoDeAgendamento }>("/api/v1/agenda/aviso")
        .then((r) => r.data),
  });
}

export interface EntradaDoSalvarAvisoDeAgendamento {
  usa_numero_do_aviso_de_caso: boolean;
  channel_session_id?: string | null;
  telefone?: string | null;
  grupo?: string | null;
  ligado: boolean;
  lembrar_antes?: boolean;
  confirma_contato?: boolean;
}

export function useGruposDaConexao(channelSessionId: string | null) {
  return useQuery({
    queryKey: ["agenda-aviso-grupos", channelSessionId],
    enabled: Boolean(channelSessionId),
    retry: false,
    queryFn: () =>
      apiClient
        .get<{ data: GrupoDoNumero[] }>(`/api/v1/channel-sessions/${channelSessionId}/groups`)
        .then((r) => r.data),
  });
}

export function useSalvarAvisoDeAgendamento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entry: EntradaDoSalvarAvisoDeAgendamento) =>
      apiClient
        .put<{ data: EstadoDaTelaDoAvisoDeAgendamento }>("/api/v1/agenda/aviso", entry)
        .then((r) => r.data),
    onSuccess: (state) => {
      qc.setQueryData(CHAVE_DO_AVISO_DE_AGENDAMENTO, state);
    },
  });
}

export function useTestarAvisoDeAgendamento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient
        .post<{ data: ResultadoDoTesteDeAgendamento }>(
          "/api/v1/agenda/aviso/teste",
          {},
          { timeoutMs: 45_000 },
        )
        .then((r) => r.data),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: CHAVE_DO_AVISO_DE_AGENDAMENTO });
    },
  });
}
