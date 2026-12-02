"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { ContagemDaCampanha, TaxasDaCampanha } from "@/lib/campanhas/metricas";
import type { FonteDaCampanha } from "@/lib/campanhas/modelo";
import type { StatusDaCampanha } from "@/lib/campanhas/tipos";

export interface CampanhaDaLista {
  id: string;
  name: string;
  status: StatusDaCampanha;
  channel_session_id: string;
  snapshot_total: number;
  snapshot_eligible: number;
  snapshot_excluded: number;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  created_by: string | null;
  message_mode?: "text" | "template";
  provider_template_name?: string | null;
}

export interface CampanhaDetalhada extends CampanhaDaLista {
  channel_session_ids?: string[];
  pipeline_id?: string | null;
  stage_id?: string | null;
  agent_id?: string | null;
  description: string | null;
  message_body: string | null;
  email_subject?: string | null;
  base_legal: string;
  lia_ref: string | null;
  audience_filter: Record<string, unknown>;
  content_version: number;
  prepared_at: string | null;
  paused_at: string | null;
  failure_code: string | null;
  failure_detail?: string | null;
  provider_template_language?: string | null;
  provider_template_variables?: Record<string, FonteDaCampanha>;
  intervalo_segundos: number | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;
  teto_diario: number | null;
  teto_horario: number | null;
  velocidade?: "gradual" | "rapida" | "transmissao";
  provider_broadcast_id?: string | null;
  split_messages?: boolean;
}

export interface Destinatario {
  id: string;
  contact_id: string;
  channel_session_id: string | null;
  status: string;
  eligibility_status: string;
  exclusion_reason: string | null;
  legenda_da_exclusao: string | null;
  motivo_da_falha?: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  replied_at: string | null;
  contacts: { name: string | null; display_name: string | null } | null;
}

export interface Metricas {
  contagem: ContagemDaCampanha;
  taxas: TaxasDaCampanha;
  progresso: number;
  parcial: boolean;
}

export interface PreviaDaAudiencia {
  total: number;
  elegiveis: number;
  excluidos: number;
  motivos: Record<string, number>;
  truncado: boolean;
  amostra: Array<{ nome: string | null; motivo: string | null }>;
  legenda: Record<string, string>;
}

const IN_MOTION: ReadonlySet<StatusDaCampanha> = new Set([
  "preparing",
  "running",
  "scheduled",
]);

export function useCampanhas(filters: { status?: string; limit?: number }) {
  return useInfiniteQuery({
    queryKey: ["campanhas", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams();
      if (filters.status) qs.set("status", filters.status);
      qs.set("limit", String(filters.limit ?? 30));
      if (pageParam) qs.set("cursor", pageParam);
      try {
        return await apiClient.get<{ data: CampanhaDaLista[]; meta?: { cursor?: string; has_more?: boolean } }>(
          `/api/v1/campaigns?${qs.toString()}`,
        );
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    getNextPageParam: (last) => (last.meta?.has_more ? last.meta.cursor : undefined),
  });
}

export function useCampanha(id: string) {
  return useQuery({
    queryKey: ["campanha", id],
    queryFn: async () => (await apiClient.get<{ data: CampanhaDetalhada }>(`/api/v1/campaigns/${id}`)).data,
    refetchInterval: (q) => (q.state.data && IN_MOTION.has(q.state.data.status) ? 10_000 : false),
  });
}

export function useMetricasDaCampanha(id: string, status?: StatusDaCampanha) {
  return useQuery({
    queryKey: ["campanha-metricas", id],
    queryFn: async () =>
      (await apiClient.get<{ data: Metricas }>(`/api/v1/campaigns/${id}/metrics`)).data,
    refetchInterval: status && IN_MOTION.has(status) ? 10_000 : false,
  });
}

export function useDestinatarios(id: string, filters: { status?: string }) {
  return useInfiniteQuery({
    queryKey: ["campanha-destinatarios", id, filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams();
      if (filters.status) qs.set("status", filters.status);
      qs.set("limit", "50");
      if (pageParam) qs.set("cursor", pageParam);
      return await apiClient.get<{
        data: Destinatario[];
        meta?: { cursor?: string; has_more?: boolean };
      }>(`/api/v1/campaigns/${id}/recipients?${qs.toString()}`);
    },
    getNextPageParam: (last) => (last.meta?.has_more ? last.meta.cursor : undefined),
  });
}

export type AcaoDeCampanha =
  | "preparar"
  | "iniciar"
  | "agendar"
  | "pausar"
  | "retomar"
  | "cancelar"
  | "duplicar"
  | "testar";

export function useAcaoDeCampanha(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entry: { acao: AcaoDeCampanha; corpo?: Record<string, unknown> }) =>
      await apiClient.post<{ data: Record<string, unknown> }>(
        `/api/v1/campaigns/${id}/${entry.acao}`,
        entry.corpo ?? {},
      ),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["campanha", id] });
      void qc.invalidateQueries({ queryKey: ["campanha-metricas", id] });
      void qc.invalidateQueries({ queryKey: ["campanha-destinatarios", id] });
      void qc.invalidateQueries({ queryKey: ["campanhas"] });
    },
    onError: (err) => showApiError(err),
  });
}

export function usePreviaDaAudiencia() {
  return useMutation({
    mutationFn: async (body: {
      audience_filter: Record<string, unknown>;
      message_body: string;
      campaign_id?: string;
      modelo?: {
        channel_session_id: string;
        name: string;
        language: string;
        variables: Record<string, FonteDaCampanha>;
      };
    }) => (await apiClient.post<{ data: PreviaDaAudiencia }>("/api/v1/campaigns/preview", body)).data,
    onError: (err) => showApiError(err),
  });
}

export function useCriarCampanha() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: Record<string, unknown>) =>
      (await apiClient.post<{ data: CampanhaDaLista }>("/api/v1/campaigns", body)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campanhas"] }),
    onError: (err) => showApiError(err),
  });
}

export function useEditarCampanha(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: Record<string, unknown>) =>
      (await apiClient.patch<{ data: CampanhaDetalhada }>(`/api/v1/campaigns/${id}`, body)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["campanha", id] });
      void qc.invalidateQueries({ queryKey: ["campanhas"] });
    },
    onError: (err) => showApiError(err),
  });
}

export interface VariavelDoModelo {
  chave: string;
  rotulo: string;
  tipo: "texto" | "midia" | "sufixo_de_link" | "cupom" | "nao_suportada";
  origens: FonteDaCampanha["kind"][];
  contexto_antes: string;
  contexto_depois: string;
}

export interface ModeloParaCampanha {
  name: string;
  language: string;
  status: string;
  category: string | null;
  aprovado: boolean;
  parameter_format: string | null;
  components: unknown;
  saved_values: Record<string, string>;
  variaveis: VariavelDoModelo[];
}

export function useModelosDaCampanha(channelSessionId: string) {
  return useQuery({
    queryKey: ["campanhas", "modelos", channelSessionId],
    enabled: channelSessionId !== "",
    queryFn: async () =>
      (
        await apiClient.get<{
          data: { modo: "text" | "template" | null; transmissao: boolean; modelos: ModeloParaCampanha[] };
        }>(
          `/api/v1/campaigns/modelos?channel_session_id=${encodeURIComponent(channelSessionId)}`,
        )
      ).data,
  });
}
