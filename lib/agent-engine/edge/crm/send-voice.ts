
import type { SupabaseClient } from "@supabase/supabase-js";

import { bodyHash, resolverChaveDoLedger, type Intent, type LedgerStore } from "./send-ledger";
import { mimeDoCaminhoDeVoz } from "@/lib/ai/voz/formato";
import { sintetizarVoz, type SintetizarVozInput } from "@/lib/ai/voz/sintetizar";
import { custoDeVozCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";

export interface ResolverCaminhoDeVozInput {
  store: LedgerStore;

  identidade: Omit<Intent, "body">;

  textoFalado: string;
  voz: Omit<SintetizarVozInput, "texto">;

  upload: (audio: Buffer, mimeType: string) => Promise<string>;
}

export interface ResolverCaminhoDeVozResultado {
  mediaStoragePath: string;
  mimeType: string;

  caracteres: number;

  sintetizouAgora: boolean;
}

export async function resolverCaminhoDeVoz(
  input: ResolverCaminhoDeVozInput,
): Promise<ResolverCaminhoDeVozResultado> {
  const intent: Intent = { ...input.identidade, body: input.textoFalado };
  const hash = bodyHash(input.textoFalado);
  const resolution = await resolverChaveDoLedger(input.store, intent, hash);

  if (resolution.kind === "already_sent" || resolution.kind === "blocked") {


    throw new VozLedgerTerminalError(
      resolution.kind,
      resolution.key,
      resolution.kind === "already_sent" ? resolution.crmMessageId : null,
    );
  }

  const existingPath = resolution.row?.media_storage_path ?? null;
  if (existingPath) {
    return {
      mediaStoragePath: existingPath,


      mimeType: mimeDoCaminhoDeVoz(existingPath),
      caracteres: input.textoFalado.length,
      sintetizouAgora: false,
    };
  }

  const { audio, mimeType, caracteres: characters } = await sintetizarVoz({
    ...input.voz,
    texto: input.textoFalado,
  });


  const { upload: uploadAudio } = input;
  const path = await uploadAudio(audio, mimeType);
  const storedPath = await input.store.setMediaPath(input.identidade.tenantId, resolution.key, path);
  return {

    mediaStoragePath: storedPath,
    mimeType,
    caracteres: characters,
    sintetizouAgora: storedPath === path,
  };
}



export function registrarCustoDeVoz(params: {
  supabase: SupabaseClient;
  organizationId: string;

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
