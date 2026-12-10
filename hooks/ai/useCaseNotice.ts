"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { ScreenNotice, NoticeConnection, ScreenNoticeMember } from "@/lib/escalation/estado-do-aviso";
import type { MotivoDoTeste } from "@/lib/escalation/aviso-de-teste";
import type { ScreenDelivery } from "@/lib/escalation/tela-do-aviso";
import type { NoticeLoop } from "@/lib/escalation/laco-do-aviso";

export const NOTICE_KEY = ["ai-aviso-de-caso"] as const;

export interface DisplayNoticeConfig {
  channel_session_id: string | null;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
  modelo_id?: string | null;
  atualizado_em: string;
  destino_modo: "fixo" | "responsavel";
}

export interface NoticeState {
  config: DisplayNoticeConfig | null;
  equipe: ScreenNoticeMember[];
  equipe_indisponivel?: boolean;
  conexoes: NoticeConnection[];
  avisos: ScreenNotice[];
  pode_ligar: boolean;
  entregas: ScreenDelivery[];
  laco: NoticeLoop;
}

export interface TestResult {
  enviado: boolean;
  destinoMascarado?: string;
  codigo?: MotivoDoTeste;
  liberaEm?: string;
  detalhe?: string;
}

export function useCaseNotice() {
  return useQuery({
    queryKey: NOTICE_KEY,
    retry: (attempts, error) => {
      const status = error instanceof ApiError ? error.status : null;
      if (status !== null && status >= 400 && status < 500) return false;
      return attempts < 2;
    },
    retryDelay: (attempt) => 800 * (attempt + 1),
    queryFn: () =>
      apiClient.get<{ data: NoticeState }>("/api/v1/ai/cases/alerta").then((r) => r.data),
  });
}

export interface SaveInput {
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

export function useSaveCaseNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entry: SaveInput) =>
      apiClient
        .put<{ data: NoticeState }>("/api/v1/ai/cases/alerta", entry)
        .then((r) => r.data),
    onSuccess: (state) => {
      qc.setQueryData(NOTICE_KEY, state);
    },
  });
}

export function useRemoveCaseNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.delete<{ data: NoticeState }>("/api/v1/ai/cases/alerta").then((r) => r.data),
    onSuccess: (state) => {
      qc.setQueryData(NOTICE_KEY, state);
    },
  });
}

export function useTestCaseNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient
        .post<{ data: TestResult }>(
          "/api/v1/ai/cases/alerta/teste",
          {},
          {
            timeoutMs: 45_000,
          },
        )
        .then((r) => r.data),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: NOTICE_KEY });
    },
  });
}
