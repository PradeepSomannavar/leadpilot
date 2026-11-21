"use client";
/** O AVISO DE CASO NO WHATSAPP — o lado do cliente. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { AvisoDaTela, ConexaoParaAviso, MembroDoAvisoNaTela } from "@/lib/escalacao/estado-do-aviso";
import type { MotivoDoTeste } from "@/lib/escalacao/aviso-de-teste";
import type { EntregaNaTela } from "@/lib/escalacao/tela-do-aviso";
import type { LacoDoAviso } from "@/lib/escalacao/laco-do-aviso";

export const CHAVE_DO_AVISO = ["ai-aviso-de-caso"] as const;

export interface ConfigDoAvisoNaTela {
  channel_session_id: string | null;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
  /** O modelo aprovado que leva o aviso pela conexão que só manda modelo (9094). */
  modelo_id?: string | null;
  atualizado_em: string;
  /** `fixo` (o número da empresa) ou `responsavel` (#3803). */
  destino_modo: "fixo" | "responsavel";
}

export interface EstadoDoAviso {
  config: ConfigDoAvisoNaTela | null;
  /** A equipe e o WhatsApp de cada um (#3803). */
  equipe: MembroDoAvisoNaTela[];
  /**
   * `true` = a leitura dos números da equipe falhou, e `equipe` está vazia por
   * isso.
   */
  equipe_indisponivel?: boolean;
  conexoes: ConexaoParaAviso[];
  avisos: AvisoDaTela[];
  pode_ligar: boolean;
  entregas: EntregaNaTela[];
  laco: LacoDoAviso;
}

export interface ResultadoDoTeste {
  enviado: boolean;
  destinoMascarado?: string;
  codigo?: MotivoDoTeste;
  liberaEm?: string;
  detalhe?: string;
}

/** Repete o que é PASSAGEIRO, nunca o que é veredito. */
export function useAvisoDeCaso() {
  return useQuery({
    queryKey: CHAVE_DO_AVISO,
    retry: (tentativas, erro) => {
      const status = erro instanceof ApiError ? erro.status : null;
      if (status !== null && status >= 400 && status < 500) return false;
      return tentativas < 2;
    },
    retryDelay: (tentativa) => 800 * (tentativa + 1),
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
  /** `true` = "eu sei que esse número é um cliente meu, e quero mesmo assim". */
  confirma_contato?: boolean;
  /** COMO escolher quem recebe (#3803). Ausente = `fixo`, o default do banco. */
  destino_modo?: "fixo" | "responsavel";
  /**
   * O WhatsApp de cada pessoa da equipe. Três estados, e a diferença entre eles
   * é a diferença entre salvar e apagar (#3935):
   */
  responsaveis?: Array<{ user_id: string; whatsapp?: string | null }>;
  /** `null` = sem modelo (texto livre). Ver a rota. */
  modelo_id?: string | null;
}

export function useSalvarAvisoDeCaso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entrada: EntradaDoSalvar) =>
      apiClient
        .put<{ data: EstadoDoAviso }>("/api/v1/ai/cases/alerta", entrada)
        .then((r) => r.data),
    onSuccess: (estado) => {
      // O PUT devolve o estado recalculado: escrever no cache evita o piscar de
      // uma tela que volta ao valor antigo enquanto o GET seguinte não chega.
      qc.setQueryData(CHAVE_DO_AVISO, estado);
    },
  });
}

/**
 * A REMOÇÃO do destinatário (issue #3338) — o `DELETE` que devolve o número à
 * ingestão normal, sem exigir um número substituto.
 */
export function useRemoverAvisoDeCaso() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient.delete<{ data: EstadoDoAviso }>("/api/v1/ai/cases/alerta").then((r) => r.data),
    onSuccess: (estado) => {
      qc.setQueryData(CHAVE_DO_AVISO, estado);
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
            // O envio passa por transporte de terceiro com timeout próprio de 5s
            // no motor; 30s é o default de mutação e não cobre a fila antes dele.
            timeoutMs: 45_000,
          },
        )
        .then((r) => r.data),
    onSettled: () => {
      // A mensagem de teste SAIU pelo número: ela entra na conta do aquecimento,
      // e o "hoje: 7 de 20" da tela precisa refletir isso.
      qc.invalidateQueries({ queryKey: CHAVE_DO_AVISO });
    },
  });
}
