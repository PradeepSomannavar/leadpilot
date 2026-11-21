/**
 * Capability registry model-agnóstico (Onda 3). Decide se a mídia do turno vai
 * como PARTE NATIVA (image/file) além do derivado textual.
 */
export interface ModelCapabilities {
  image: boolean;
  pdf: boolean;
}

const NATIVE: ModelCapabilities = { image: true, pdf: true };
const NONE: ModelCapabilities = { image: false, pdf: false };

// Famílias flagship dos 3 providers aceitam imagem+pdf via content parts da AI SDK.
const PROVIDER_DEFAULT: Record<string, ModelCapabilities> = {
  anthropic: NATIVE,
  openai: NATIVE,
  google: NATIVE,
};

/** Provedores em que a capacidade é do MODELO, não do provedor. */
const ROTEADORES = new Set(["openrouter", "requesty", "custom"]);

/** Este provedor é um ROTEADOR (revende modelos de vários fabricantes)? */
export function ehRoteador(provider: string): boolean {
  return ROTEADORES.has(provider?.toLowerCase() ?? "");
}

// Substrings de modelos que NÃO são de chat multimodal (embeddings, TTS, etc.)
// — rebaixam mesmo num provider capaz. Deny-list explícita e pequena.
const TEXT_ONLY_HINTS = ["embedding", "tts", "whisper", "moderation"];

export function modelCapabilities(provider: string, modelId: string): ModelCapabilities {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return { ...NONE };
  const p = provider?.toLowerCase();
  // Num roteador, quem responde é o fabricante do prefixo: `openai/gpt-4o` →
  // `openai`.
  if (ROTEADORES.has(p ?? "")) {
    const fabricante = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
    return { ...(PROVIDER_DEFAULT[fabricante] ?? NONE) };
  }
  const base = PROVIDER_DEFAULT[p] ?? NONE;
  return { ...base };
}

/**
 * Distingue "sei que não consegue" de "não sei" — a diferença que o aviso ao
 * operador precisa dizer.
 */
export function capacidadeEhConhecida(provider: string, modelId: string): boolean {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return true;
  const p = provider?.toLowerCase() ?? "";
  if (ROTEADORES.has(p)) {
    const fabricante = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
    return PROVIDER_DEFAULT[fabricante] !== undefined;
  }
  return PROVIDER_DEFAULT[p] !== undefined;
}

/**
 * Este MODELO aceita áudio como ENTRADA — ou seja, consegue transcrever uma
 * nota de voz sem passar pela API de transcrição de ninguém (#2171).
 */
export function transcreveAudio(provider: string, modelId: string): boolean {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return false;
  const p = provider?.toLowerCase() ?? "";
  if (ROTEADORES.has(p)) {
    const fabricante = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
    return fabricante === "google" || (fabricante === "openai" && id.includes("audio"));
  }
  if (p === "google") return true;
  if (p === "openai") return id.includes("audio");
  return false;
}
