/**
 * Transcrição via ElevenLabs Scribe — a segunda opção do menu de
 * `transcricao_de_audio` (ver `lib/ai/pontos/registro.ts`).
 */
import { extFor, type TranscriptionProvider } from "./transcription";

export interface ElevenLabsTranscriptionCreds {
  apiKey: string;
  /** Default `scribe_v1` — o mesmo id que `registro.ts` declara no menu. */
  model?: string;
}

const BASE = "https://api.elevenlabs.io";
const DEFAULT_MODEL = "scribe_v1";

export function elevenLabsTranscriptionProvider(
  creds: ElevenLabsTranscriptionCreds,
  fetchImpl: typeof fetch = fetch,
): TranscriptionProvider {
  const model = creds.model ?? DEFAULT_MODEL;
  return {
    async transcribe(audio, mime) {
      const form = new FormData();
      form.append("model_id", model);
      form.append(
        "file",
        new Blob([new Uint8Array(audio)], { type: mime.split(";")[0]!.trim() }),
        `audio.${extFor(mime)}`,
      );
      const res = await fetchImpl(`${BASE}/v1/speech-to-text`, {
        method: "POST",
        headers: { "xi-api-key": creds.apiKey },
        body: form,
      });
      if (!res.ok) throw new Error(`transcription_${res.status}`);
      // O Scribe devolve diarização (`words[].speaker_id`) junto do texto. O
      // MVP descarta:
      const json = (await res.json()) as { text?: string };
      return json.text ?? "";
    },
  };
}
