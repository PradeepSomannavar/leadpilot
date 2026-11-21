/**
 * Transcrição de áudio plugável (Onda 3). Default: API speech-to-text
 * OpenAI-compatível (Whisper) via BYOK.
 */
import { custoDeAudioCents, type TokenUsage } from "@/lib/agent-engine/edge/llm/pricing";

export interface TranscriptionProvider {
  transcribe(audio: Buffer, mime: string): Promise<string>;
  /** Medição devolvida pelo fornecedor. O modelo de conversa traz tokens; */
  transcribeMedindo?(audio: Buffer, mime: string): Promise<{
    texto: string;
    uso: TokenUsage | null;
    custoCents?: number | null;
  }>;
}

/** Os degraus da escada que chamam `/v1/audio/transcriptions` (abaixo). */
export const ORIGENS_DA_TRANSCRICAO_POR_SERVICO = [
  "servico_da_instalacao",
  "padrao_openai_compativel",
  "padrao_openrouter",
  "elevenlabs_escolhido",
] as const;

export interface TranscriptionCreds {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  /**
   * Idiomas esperados no áudio (ISO-639-1). Vazio = o serviço detecta sozinho,
   * que é o comportamento de sempre.
   */
  languages?: readonly string[];
  /** Cabeçalhos EXTRA da chamada, por cima do `Authorization` (#3382: */
  headers?: Record<string, string> | undefined;
  /** Contrato do fornecedor, sem alterar o teto global de mídia. */
  maxAudioBytes?: number;
  /** Apenas no contrato OpenRouter: usage.cost é o total da chamada em USD. */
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

/**
 * O modelo que transcreve de verdade: o de `TRANSCRIPTION_MODEL` quando a
 * instalação o define, senão `whisper-1`.
 */
export function modeloDeTranscricaoEmVigor(doAmbiente: {
  model: string | undefined;
  apiKey: string | undefined;
  baseUrl: string | undefined;
}): string {
  const m = (doAmbiente.model ?? "").trim();
  const modeloDeOutroServico = (doAmbiente.baseUrl ?? "").trim() !== "" && (doAmbiente.apiKey ?? "").trim() === "";
  return m === "" || modeloDeOutroServico ? DEFAULT_MODEL : m;
}

/**
 * `TRANSCRIPTION_LANGUAGES` ("es" ou "pt,es") → lista de códigos. Tolerante de
 * propósito:
 */
export function idiomasDaTranscricao(bruto: string | undefined): string[] {
  return (bruto ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter((x) => /^[a-z]{2,3}$/.test(x));
}

/**
 * Como o idioma vai no corpo, conforme o modelo. Os modelos novos da OpenAI
 * (`gpt-transcribe`, `gpt-live-transcribe`) recebem a LISTA `languages[]`;
 */
export function camposDeIdioma(model: string, languages: readonly string[]): [string, string][] {
  if (languages.length === 0) return [];
  return /^gpt-(live-)?transcribe\b/.test(model)
    ? languages.map((l): [string, string] => ["languages[]", l])
    : [["language", languages[0]!]];
}

/** Exportada: `transcription-elevenlabs.ts` precisa do mesmo mapeamento MIME→extensão. */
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
  const transcrever = async (audio: Buffer, mime: string) => {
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
    for (const [campo, valor] of camposDeIdioma(model, creds.languages ?? [])) form.append(campo, valor);
    const res = await fetchImpl(`${base}/v1/audio/transcriptions`, {
      method: "POST",
      headers: { ...creds.headers, Authorization: `Bearer ${creds.apiKey}` },
      body: form,
    });
    if (!res.ok) throw new Error(`transcription_${res.status}`);
    const json = (await res.json()) as { text?: string; usage?: { cost?: unknown; seconds?: unknown } };
    // `usage.cost` só no contrato que o declara em USD (OpenRouter): outro servidor
    // compatível poderia devolver `cost` noutra unidade.
    const custoEmUsd = creds.medirCustoEmUsd ? json.usage?.cost : undefined;
    const informado = typeof custoEmUsd === "number" && Number.isFinite(custoEmUsd) && custoEmUsd >= 0
      && Number.isFinite(custoEmUsd * 100) ? custoEmUsd * 100 : null;
    // O preço da OpenAI só vale para pedido que FOI à OpenAI: um servidor
    // compatível (Groq, local) que aceite o nome `whisper-1` cobra outra coisa.
    const porDuracao = base === DEFAULT_BASE ? custoDeAudioCents(model, json.usage?.seconds) : null;
    return { texto: json.text ?? "", uso: null, custoCents: informado ?? porDuracao };
  };
  return {
    transcribe: async (audio, mime) => (await transcrever(audio, mime)).texto,
    transcribeMedindo: transcrever,
  };
}
