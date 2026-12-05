"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { ScreenNotice, NoticeConnection, ScreenNoticeMember } from "@/lib/escalacao/estado-do-aviso";
import type { MotivoDoTeste } from "@/lib/escalacao/aviso-de-teste";
import type { ScreenDelivery } from "@/lib/escalacao/tela-do-aviso";
import type { NoticeLoop } from "@/lib/escalacao/laco-do-aviso";

export const CHAVE_DO_AVISO = ["ai-aviso-de-caso"] as const;

export interface ConfigDoAvisoNaTela {
  channel_session_id: string | null;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
  modelo_id?: string | null;
  atualizado_em: string;
  destino_modo: "fixo" | "responsavel";
}

export interface EstadoDoAviso {
  config: ConfigDoAvisoNaTela | null;
  equipe: ScreenNoticeMember[];
  equipe_indisponivel?: boolean;
  conexoes: NoticeConnection[];
  avisos: ScreenNotice[];
  pode_ligar: boolean;
  entregas: ScreenDelivery[];
  laco: NoticeLoop;
}

export interface ResultadoDoTeste {
  enviado: boolean;
  destinoMascarado?: string;
  codigo?: MotivoDoTeste;
  liberaEm?: string;
  detalhe?: string;
}

export function useAvisoDeCaso() {
  return useQuery({
    queryKey: CHAVE_DO_AVISO,
    retry: (attempts, error) => {
      const status = error instanceof ApiError ? error.status : null;
      if (status !== null && status >= 400 && status < 500) return false;
      return attempts < 2;
    },
    retryDelay: (attempt) => 800 * (attempt + 1),
    queryFn: () =>
      apiClient.get<{ data: EstadoDoAviso }>("/api/v1/ai/cases/alerta").then((r) => r.data),
  });
}

export interface EntradaDoSalvar {
  channel_session_id: string;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
  confirma_contato?: boolean;
  destino_modo?: "fixo" | "responsavel";
  responsaveis?: Array<{ user_id: string; whatsapp?: string | null }>;
  modelo_id?: string | null;
}

export function useSalvarAvisoDeCaso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entry: EntradaDoSalvar) =>
      apiClient
        .put<{ data: EstadoDoAviso }>("/api/v1/ai/cases/alerta", entry)
        .then((r) => r.data),
    onSuccess: (state) => {
      qc.setQueryData(CHAVE_DO_AVISO, state);
    },
  });
}

export function useRemoverAvisoDeCaso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.delete<{ data: EstadoDoAviso }>("/api/v1/ai/cases/alerta").then((r) => r.data),
    onSuccess: (state) => {
      qc.setQueryData(CHAVE_DO_AVISO, state);
    },
  });
}

export function useTestarAvisoDeCaso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient
        .post<{ data: ResultadoDoTeste }>(
          "/api/v1/ai/cases/alerta/teste",
          {},
          {
            timeoutMs: 45_000,
          },
        )
        .then((r) => r.data),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: CHAVE_DO_AVISO });
    },
  });
}
