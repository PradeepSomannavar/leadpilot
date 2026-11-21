/**
 * SÍNTESE DE VOZ, IDEMPOTENTE POR (job_id, seq) — Fase 6a do plano de voz
 * (`docs/superpowers/plans/2026-10-29-voz-elevenlabs.md`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { bodyHash, resolverChaveDoLedger, type Intent, type LedgerStore } from "./send-ledger";
import { mimeDoCaminhoDeVoz } from "@/lib/ai/voz/formato";
import { sintetizarVoz, type SintetizarVozInput } from "@/lib/ai/voz/sintetizar";
import { custoDeVozCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";

export interface ResolverCaminhoDeVozInput {
  store: LedgerStore;
  /** Identidade do ledger — mesma de `sendWithLedger`. */
  identidade: Omit<Intent, "body">;
  /** O texto FALADO (já passou por `textoFalavel`) — é o que o hash do ledger cobre. */
  textoFalado: string;
  voz: Omit<SintetizarVozInput, "texto">;
  /**
   * Quem sabe gravar no Storage e devolver o path — injetado para este módulo
   * não conhecer Supabase Storage nem a convenção de nome de arquivo além do …
   */
  upload: (audio: Buffer, mimeType: string) => Promise<string>;
}

export interface ResolverCaminhoDeVozResultado {
  mediaStoragePath: string;
  mimeType: string;
  /** Caracteres de `textoFalado` — a unidade que `custoDeVozCents` cobra. */
  caracteres: number;
  /** false quando a síntese já tinha acontecido numa tentativa anterior (retry). */
  sintetizouAgora: boolean;
}

export async function resolverCaminhoDeVoz(
  input: ResolverCaminhoDeVozInput,
): Promise<ResolverCaminhoDeVozResultado> {
  const intent: Intent = { ...input.identidade, body: input.textoFalado };
  const hash = bodyHash(input.textoFalado);
  const resolucao = await resolverChaveDoLedger(input.store, intent, hash);

  if (resolucao.kind === "already_sent" || resolucao.kind === "blocked") {
    // O chamador (sendTurnMessage) decide o que fazer com isto — aqui só se
    // recusa a pagar uma síntese para um envio que já terminou ou foi vetado.
    throw new VozLedgerTerminalError(
      resolucao.kind,
      resolucao.key,
      resolucao.kind === "already_sent" ? resolucao.crmMessageId : null,
    );
  }

  const pathExistente = resolucao.row?.media_storage_path ?? null;
  if (pathExistente) {
    return {
      mediaStoragePath: pathExistente,
      // O formato da tentativa anterior está no CAMINHO (`.ogg` = opus do canal
      // oficial); `audio/mpeg` fixo mandaria a etiqueta errada no retry.
      mimeType: mimeDoCaminhoDeVoz(pathExistente),
      caracteres: input.textoFalado.length,
      sintetizouAgora: false,
    };
  }

  const { audio, mimeType, caracteres } = await sintetizarVoz({
    ...input.voz,
    texto: input.textoFalado,
  });
  // Quem fala com o Storage é o `upload` injetado (`uploadDeVoz`, em
  // inbound-turn.ts) — é lá que a chave do objeto é montada e registrada em …
  const { upload: subirAudio } = input;
  const path = await subirAudio(audio, mimeType);
  const pathGravado = await input.store.setMediaPath(input.identidade.tenantId, resolucao.key, path);
  return {
    // `setMediaPath` devolve o que FICOU gravado — se uma corrida (improvável:
    mediaStoragePath: pathGravado,
    mimeType,
    caracteres,
    sintetizouAgora: pathGravado === path,
  };
}

/**
 * A linha do ledger já tem um desfecho TERMINAL (aceita ou vetada) para esta
 * identidade — sintetizar seria pagar por um áudio que não vai a lugar …
 */
/**
 * Registra o CUSTO da síntese em `llm_calls` — é o que faz `voz_enabled` ter
 * teto.
 */
export function registrarCustoDeVoz(params: {
  supabase: SupabaseClient;
  organizationId: string;
  /**
   * Achado na revisão de código, antes da Fase 7: faltava — e sem ele a
   * linha nasce com `job_id` NULL.
   */
  jobId: string | null;
  caracteres: number;
  modelId: string;
}): void {
  queueMicrotask(() => {
    void (async () => {
      try {
        const { error } = await params.supabase.from("llm_calls").insert({
          organization_id: params.organizationId,
          job_id: params.jobId,
          purpose: "sintese_de_voz",
          provider: "elevenlabs",
          model: params.modelId,
          input_tokens: 0,
          output_tokens: 0,
          cost_cents: custoDeVozCents(params.caracteres),
        });
        if (error) {
          logger.warn("[send-voice] custo de síntese não gravado em llm_calls", {
            organization_id: params.organizationId,
            error: error.message,
          });
        }
      } catch (err) {
        logger.warn("[send-voice] insert de custo de síntese lançou", {
          organization_id: params.organizationId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  });
}

export class VozLedgerTerminalError extends Error {
  constructor(
    public readonly kind: "already_sent" | "blocked",
    public readonly key: string,
    public readonly crmMessageId: string | null,
  ) {
    super(`voice synthesis refused: the ledger row is already '${kind}'`);
    this.name = "VozLedgerTerminalError";
  }
}
