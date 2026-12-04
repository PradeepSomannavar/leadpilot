
import {
  ehContainerOgg,
  MIME_DA_NOTA_DE_VOZ_OPUS,
  SAIDA_OPUS_DA_ELEVENLABS,
  type FormatoDaVoz,
} from "./formato";

export interface SintetizarVozInput {
  apiKey: string;
  voiceId: string;

  modelId?: string;
  texto: string;

  stability?: number;

  similarityBoost?: number;

  formato?: FormatoDaVoz;
}

export interface SintetizarVozResultado {
  audio: Buffer;

  mimeType: string;

  caracteres: number;
}

const DEFAULT_MODEL = "eleven_multilingual_v2";




import { ErroDoProvedorDeVoz } from "./erro-do-provedor";

export { ErroDoProvedorDeVoz };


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

export async function sintetizarVoz(
  input: SintetizarVozInput,
  fetchImpl: typeof fetch = fetch,
): Promise<SintetizarVozResultado> {
  const opus = input.formato === "ogg_opus";
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(input.voiceId)}${
    opus ? `?output_format=${SAIDA_OPUS_DA_ELEVENLABS}` : ""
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
    throw new ErroDoProvedorDeVoz(res.status, refusalReason(body));
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (opus) {


    if (!ehContainerOgg(audio)) throw new Error("synthesis_formato_inesperado");
    return { audio, mimeType: MIME_DA_NOTA_DE_VOZ_OPUS, caracteres: input.texto.length };
  }
  return {
    audio,
    mimeType: res.headers.get("content-type") ?? "audio/mpeg",
    caracteres: input.texto.length,
  };
}
