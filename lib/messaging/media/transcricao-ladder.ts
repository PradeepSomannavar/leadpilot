import { generateText } from "ai";

import { canTranscribeAudio } from "@/lib/agent-engine/edge/llm/capabilities";
import {
  OPENROUTER_ENDPOINT,
  openRouterAttributionHeaders,
  createDefaultRegistry,
  providerFetch,
} from "@/lib/agent-engine/edge/llm/providers";
import { env } from "@/lib/env";

import type { TranscriptionProvider } from "@/lib/messaging/media/transcription";
import { elevenLabsTranscriptionProvider } from "@/lib/messaging/media/transcription-elevenlabs";
import {
  apiTranscriptionProvider,
  transcriptionLanguages,
  activeTranscriptionModel,
  type TRANSCRIPTION_ORIGINS_BY_SERVICE,
} from "@/lib/messaging/media/transcription";

export type TranscriptionOrigin =
  | (typeof TRANSCRIPTION_ORIGINS_BY_SERVICE)[number]
  | "modelo_da_organizacao"
  | "nada";

export interface TranscriptionAnnouncement {
  provider: string;
  modelId: string | null;
}

export const TRANSCRIPTION_REASONS = {
  elevenlabsEscolhido:
    "the organization chose ElevenLabs (Scribe) to listen to audio, with its own ElevenLabs key",
  servicoDaInstalacao:
    "the transcription service configured on this installation (TRANSCRIPTION_API_KEY) is what listens to the audio",
  chaveOpenai: "the OpenAI key of this organization or installation uses the usual transcription standard",
  modeloDaOrganizacao:
    "the organization's conversation model declares the audio capability and transcribes with its own key",
  openrouterDaConversa:
    "this organization's conversation provider is OpenRouter, which transcribes in its own API with the same key",
  semModeloDeConversa:
    "I could not resolve this organization's conversation model, and there is no OpenAI key to transcribe",
  modeloSemAudio:
    "the organization's conversation model does not declare the audio capability, and there is no OpenAI key for the transcription service",
  ninguem: "there is no OpenAI key nor a conversation model with the audio capability in this organization",
} as const;

export const OPENROUTER_TRANSCRIPTION_MODEL = "openai/whisper-large-v3";
/** Multipart oficial: 25 MB. O teto global do Storage continua 50 MiB. */
export const OPENROUTER_MULTIPART_LIMIT_BYTES = 25_000_000;

export interface OrganizationConversation {
  provider: string;
  apiKey: string | null;
  modelId: string | null;
  baseUrl?: string | null;
}

export interface TranscriptionDecision {
  origem: TranscriptionOrigin;
  transcriber: TranscriptionProvider | null;
  motivo: string;
  anuncio: TranscriptionAnnouncement;
}


function promptOfTranscription(languages: readonly string[]): string {
  const language =
    languages.length > 0
      ? ` The audio is in ${languages.join(" ou ")} — transcribe it in that language.`
      : "";
  return `Transcribe the attached audio. Return only what was said, without comments, labels or quotes.${language}`;
}

export const TRANSCRIPTION_OUTPUT_CAP = 8192;

export function transcribeWithModel(template: {
  provider: string;
  modelId: string;
  apiKey: string;
  baseUrl?: string | null;
  languages?: readonly string[];
}): TranscriptionProvider {
  const registry = createDefaultRegistry();
  const transcribeMeasured: NonNullable<TranscriptionProvider["transcribeMedindo"]> = async (audio, mime) => {
    const factory = registry[template.provider];
    if (!factory) {
      throw new Error(`transcription_provider_unavailable: ${template.provider}`);
    }
    const res = await generateText({
      model: factory(template.apiKey, template.modelId, template.baseUrl ?? undefined),
      messages: [
        {
          role: "user",
          content: [
            { type: "file", data: audio, mediaType: mime.split(";")[0]!.trim() },
            { type: "text", text: promptOfTranscription(template.languages ?? []) },
          ],
        },
      ],
      maxOutputTokens: TRANSCRIPTION_OUTPUT_CAP,
    });
    return {
      texto: (res.text ?? "").trim(),
      uso: {
        inputTokens: res.usage.inputTokens ?? 0,
        outputTokens: res.usage.outputTokens ?? 0,
        cacheReadTokens: res.usage.inputTokenDetails.cacheReadTokens ?? 0,
        cacheWriteTokens: res.usage.inputTokenDetails.cacheWriteTokens ?? 0,
      },
    };
  };
  return {
    transcribe: async (audio, mime) => (await transcribeMeasured(audio, mime)).texto,
    transcribeMedindo: transcribeMeasured,
  };
}

export async function decideTranscription(entry: {
  conversa?: OrganizationConversation | null;
  idiomas?: readonly string[];
  chaveOpenai?: () => Promise<string | null>;
  elevenlabsEscolhido?: () => Promise<{ apiKey: string; modelId: string } | null>;
}): Promise<TranscriptionDecision> {
  const languagesLocal = entry.idiomas ?? transcriptionLanguages(env.TRANSCRIPTION_LANGUAGES);

  const scribe = entry.elevenlabsEscolhido ? await entry.elevenlabsEscolhido() : null;
  if (scribe) {
    return {
      origem: "elevenlabs_escolhido",
      transcriber: elevenLabsTranscriptionProvider({ apiKey: scribe.apiKey, model: scribe.modelId }),
      motivo: TRANSCRIPTION_REASONS.elevenlabsEscolhido,
      anuncio: { provider: "elevenlabs", modelId: scribe.modelId },
    };
  }

  const service = env.TRANSCRIPTION_API_KEY;
  if (service) {
    // exatamente o modelo que o transcriber abaixo vai mandar: o de
    const template = activeTranscriptionModel({
      model: env.TRANSCRIPTION_MODEL,
      apiKey: service,
      baseUrl: env.TRANSCRIPTION_BASE_URL,
    });
    return {
      origem: "servico_da_instalacao",
      transcriber: apiTranscriptionProvider({
        apiKey: service,
        baseUrl: env.TRANSCRIPTION_BASE_URL || undefined,
        model: env.TRANSCRIPTION_MODEL || undefined,
        languages: languagesLocal,
      }),
      motivo: TRANSCRIPTION_REASONS.servicoDaInstalacao,
      anuncio: { provider: "openai", modelId: template },
    };
  }

  const keyOpenai = entry.chaveOpenai ? await entry.chaveOpenai() : null;
  if (keyOpenai) {
    const template = activeTranscriptionModel({
      model: env.TRANSCRIPTION_MODEL,
      apiKey: env.TRANSCRIPTION_API_KEY,
      baseUrl: env.TRANSCRIPTION_BASE_URL,
    });
    return {
      origem: "padrao_openai_compativel",
      transcriber: apiTranscriptionProvider({
        apiKey: keyOpenai,
        model: template,
        languages: languagesLocal,
      }),
      motivo: TRANSCRIPTION_REASONS.chaveOpenai,
      anuncio: { provider: "openai", modelId: template },
    };
  }

  const conversation = entry.conversa;
  if (conversation?.apiKey && (conversation.provider ?? "").toLowerCase() === "openrouter") {
    const endpoint = conversation.baseUrl || OPENROUTER_ENDPOINT;
    return {
      origem: "padrao_openrouter",
      transcriber: apiTranscriptionProvider({
        apiKey: conversation.apiKey,
        baseUrl: endpoint,
        model: OPENROUTER_TRANSCRIPTION_MODEL,
        languages: languagesLocal,
        headers: openRouterAttributionHeaders(),
        maxAudioBytes: OPENROUTER_MULTIPART_LIMIT_BYTES,
        medirCustoEmUsd: true,
      }, providerFetch(endpoint)),
      motivo: TRANSCRIPTION_REASONS.openrouterDaConversa,
      anuncio: { provider: "openrouter", modelId: OPENROUTER_TRANSCRIPTION_MODEL },
    };
  }

  if (
    conversation?.apiKey &&
    conversation.modelId &&
    canTranscribeAudio(conversation.provider, conversation.modelId)
  ) {
    return {
      origem: "modelo_da_organizacao",
      transcriber: transcribeWithModel({
        provider: conversation.provider,
        modelId: conversation.modelId,
        apiKey: conversation.apiKey,
        baseUrl: conversation.baseUrl ?? null,
        languages: languagesLocal,
      }),
      motivo: TRANSCRIPTION_REASONS.modeloDaOrganizacao,
      anuncio: { provider: conversation.provider, modelId: conversation.modelId },
    };
  }

  const reason = !conversation
    ? TRANSCRIPTION_REASONS.semModeloDeConversa
    : conversation.modelId && !canTranscribeAudio(conversation.provider, conversation.modelId)
      ? TRANSCRIPTION_REASONS.modeloSemAudio
      : TRANSCRIPTION_REASONS.ninguem;
  return {
    origem: "nada",
    transcriber: null,
    motivo: reason,
    anuncio: { provider: conversation?.provider ?? "", modelId: null },
  };
}
