
import {
  isOggContainer,
  OPUS_VOICE_NOTE_MIME,
  ELEVENLABS_OPUS_OUTPUT,
  type VoiceFormat,
} from "./formato";

export interface SynthesizeVoiceInput {
  apiKey: string;
  voiceId: string;

  modelId?: string;
  texto: string;

  stability?: number;

  similarityBoost?: number;

  formato?: VoiceFormat;
}

export interface SynthesizeVoiceResult {
  audio: Buffer;

  mimeType: string;

  caracteres: number;
}

const DEFAULT_MODEL = "eleven_multilingual_v2";




import { VoiceProviderError } from "./erro-do-provedor";

export { VoiceProviderError };


function refusalReason(body: string): string | null {
  const text = body.trim();
  if (text === "") return null;
  try {
    const json = JSON.parse(text) as { detail?: unknown };
    const detail = json.detail;
    if (typeof detail === "string" && detail.trim() !== "") return detail.trim().slice(0, 300);
    if (detail && typeof detail === "object") {
      const message = (detail as { message?: unknown }).message;
      if (typeof message === "string" && message.trim() !== "") return message.trim().slice(0, 300);
    }
  } catch {
    // Corpo não-JSON: o texto cru já é a melhor mensagem disponível.
  }
  return text.slice(0, 300);
}

export async function synthesizeVoice(
  input: SynthesizeVoiceInput,
  fetchImpl: typeof fetch = fetch,
): Promise<SynthesizeVoiceResult> {
  const opus = input.formato === "ogg_opus";
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(input.voiceId)}${
    opus ? `?output_format=${ELEVENLABS_OPUS_OUTPUT}` : ""
  }`;
  const res = await fetchImpl(
    url,
    {
      method: "POST",
      headers: {
        "xi-api-key": input.apiKey,
        "content-type": "application/json",


        accept: opus ? "*/*" : "audio/mpeg",
      },
      body: JSON.stringify({
        text: input.texto,
        model_id: input.modelId ?? DEFAULT_MODEL,
        voice_settings: {
          stability: input.stability ?? 0.5,
          similarity_boost: input.similarityBoost ?? 0.75,
        },
      }),
    },
  );
  if (!res.ok) {


    const body = await res.text().catch(() => "");
    throw new VoiceProviderError(res.status, refusalReason(body));
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (opus) {


    if (!isOggContainer(audio)) throw new Error("synthesis_formato_inesperado");
    return { audio, mimeType: OPUS_VOICE_NOTE_MIME, caracteres: input.texto.length };
  }
  return {
    audio,
    mimeType: res.headers.get("content-type") ?? "audio/mpeg",
    caracteres: input.texto.length,
  };
}
