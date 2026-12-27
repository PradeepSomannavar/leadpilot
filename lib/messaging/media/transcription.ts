import { audioCostCents, type TokenUsage } from "@/lib/agent-engine/edge/llm/pricing";

export interface TranscriptionProvider {
  transcribe(audio: Buffer, mime: string): Promise<string>;
  transcribeMedindo?(audio: Buffer, mime: string): Promise<{
    texto: string;
    uso: TokenUsage | null;
    custoCents?: number | null;
  }>;
}

/** Os degraus da escada que chamam `/v1/audio/transcriptions` (abaixo). */
export const TRANSCRIPTION_ORIGINS_BY_SERVICE = [
  "servico_da_instalacao",
  "padrao_openai_compativel",
  "padrao_openrouter",
  "elevenlabs_escolhido",
] as const;

export interface TranscriptionCreds {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  languages?: readonly string[];
  headers?: Record<string, string> | undefined;
  maxAudioBytes?: number;
  medirCustoEmUsd?: boolean;
}

export class TranscriptionTooLargeError extends Error {
  override readonly name = "transcription_audio_too_large";
  constructor(readonly limitBytes: number) {
    super("transcription_audio_too_large");
  }
}

const DEFAULT_BASE = "https://api.openai.com";
const DEFAULT_MODEL = "whisper-1";

export function activeTranscriptionModel(ofEnvironment: {
  model: string | undefined;
  apiKey: string | undefined;
  baseUrl: string | undefined;
}): string {
  const m = (ofEnvironment.model ?? "").trim();
  const templateOfOtherService = (ofEnvironment.baseUrl ?? "").trim() !== "" && (ofEnvironment.apiKey ?? "").trim() === "";
  return m === "" || templateOfOtherService ? DEFAULT_MODEL : m;
}

export function transcriptionLanguages(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter((x) => /^[a-z]{2,3}$/.test(x));
}

export function languageFields(model: string, languages: readonly string[]): [string, string][] {
  if (languages.length === 0) return [];
  return /^gpt-(live-)?transcribe\b/.test(model)
    ? languages.map((l): [string, string] => ["languages[]", l])
    : [["language", languages[0]!]];
}

export function extFor(mime: string): string {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  if (base.includes("ogg")) return "ogg";
  if (base.includes("mpeg") || base.includes("mp3")) return "mp3";
  if (base.includes("mp4") || base.includes("m4a")) return "m4a";
  if (base.includes("webm")) return "webm";
  if (base.includes("wav")) return "wav";
  return "bin";
}

export function apiTranscriptionProvider(
  creds: TranscriptionCreds,
  fetchImpl: typeof fetch = fetch,
): TranscriptionProvider {
  const rawBase = (creds.baseUrl ?? DEFAULT_BASE).trim().replace(/\/+$/, "");
  const base = rawBase.replace(/\/v1$/, "");
  const model = creds.model ?? DEFAULT_MODEL;
  const transcribeLocal = async (audio: Buffer, mime: string) => {
    if (creds.maxAudioBytes !== undefined && audio.byteLength > creds.maxAudioBytes) {
      throw new TranscriptionTooLargeError(creds.maxAudioBytes);
    }
    const form = new FormData();
    form.append("model", model);
    form.append(
      "file",
      new Blob([new Uint8Array(audio)], { type: mime.split(";")[0]!.trim() }),
      `audio.${extFor(mime)}`,
    );
    for (const [field, value] of languageFields(model, creds.languages ?? [])) form.append(field, value);
    const res = await fetchImpl(`${base}/v1/audio/transcriptions`, {
      method: "POST",
      headers: { ...creds.headers, Authorization: `Bearer ${creds.apiKey}` },
      body: form,
    });
    if (!res.ok) throw new Error(`transcription_${res.status}`);
    const json = (await res.json()) as { text?: string; usage?: { cost?: unknown; seconds?: unknown } };
    const costAtUsd = creds.medirCustoEmUsd ? json.usage?.cost : undefined;
    const provided = typeof costAtUsd === "number" && Number.isFinite(costAtUsd) && costAtUsd >= 0
      && Number.isFinite(costAtUsd * 100) ? costAtUsd * 100 : null;
    const byDuration = base === DEFAULT_BASE ? audioCostCents(model, json.usage?.seconds) : null;
    return { texto: json.text ?? "", uso: null, custoCents: provided ?? byDuration };
  };
  return {
    transcribe: async (audio, mime) => (await transcribeLocal(audio, mime)).texto,
    transcribeMedindo: transcribeLocal,
  };
}
