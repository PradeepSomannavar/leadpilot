
export interface ModelCapabilities {
  image: boolean;
  pdf: boolean;
}

const NATIVE: ModelCapabilities = { image: true, pdf: true };
const NONE: ModelCapabilities = { image: false, pdf: false };


const PROVIDER_DEFAULT: Record<string, ModelCapabilities> = {
  anthropic: NATIVE,
  openai: NATIVE,
  google: NATIVE,
};


const ROUTERS = new Set(["openrouter", "requesty", "custom"]);


export function ehRoteador(provider: string): boolean {
  return ROUTERS.has(provider?.toLowerCase() ?? "");
}



const TEXT_ONLY_HINTS = ["embedding", "tts", "whisper", "moderation"];

export function modelCapabilities(provider: string, modelId: string): ModelCapabilities {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return { ...NONE };
  const p = provider?.toLowerCase();


  if (ROUTERS.has(p ?? "")) {
    const vendor = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
    return { ...(PROVIDER_DEFAULT[vendor] ?? NONE) };
  }
  const base = PROVIDER_DEFAULT[p] ?? NONE;
  return { ...base };
}


export function capacidadeEhConhecida(provider: string, modelId: string): boolean {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return true;
  const p = provider?.toLowerCase() ?? "";
  if (ROUTERS.has(p)) {
    const vendor = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
    return PROVIDER_DEFAULT[vendor] !== undefined;
  }
  return PROVIDER_DEFAULT[p] !== undefined;
}


export function transcreveAudio(provider: string, modelId: string): boolean {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return false;
  const p = provider?.toLowerCase() ?? "";
  if (ROUTERS.has(p)) {
    const vendor = id.includes("/") ? id.slice(0, id.indexOf("/")) : "";
    return vendor === "google" || (vendor === "openai" && id.includes("audio"));
  }
  if (p === "google") return true;
  if (p === "openai") return id.includes("audio");
  return false;
}
