
export interface ProviderVoice {
  id: string;

  nome: string;

  idioma: string | null;
}

export interface VoicesResponse {
  voices?: Array<{
    voice_id?: string;
    name?: string;
    labels?: Record<string, unknown> | null;
    verified_languages?: Array<{ language?: string }> | null;
  }>;
}


export const CATALOG_TIMEOUT_MS = 3500;

export const ELEVENLABS_VOICES_URL = "https://api.elevenlabs.io/v1/voices";

function voiceLanguage(voice: NonNullable<VoicesResponse["voices"]>[number]): string | null {
  const label = voice.labels?.language;
  if (typeof label === "string" && label.trim() !== "") return label.trim();
  const verified = voice.verified_languages?.find((l) => typeof l?.language === "string" && l.language.trim() !== "");
  return verified?.language?.trim() || null;
}


export function readVoicesFromResponse(json: unknown): ProviderVoice[] {
  const voices = (json as VoicesResponse | null)?.voices;
  if (!Array.isArray(voices)) return [];
  const seenItems = new Set<string>();
  const catalog: ProviderVoice[] = [];
  for (const voice of voices) {
    const id = typeof voice?.voice_id === "string" ? voice.voice_id.trim() : "";
    if (id === "" || seenItems.has(id)) continue;
    seenItems.add(id);
    const name = typeof voice?.name === "string" && voice.name.trim() !== "" ? voice.name.trim() : id;
    catalog.push({ id, nome: name, idioma: voiceLanguage(voice) });
  }
  return catalog;
}


export async function listProviderVoices(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  maxDurationMs: number = CATALOG_TIMEOUT_MS,
): Promise<ProviderVoice[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), maxDurationMs);
  try {
    const res = await fetchImpl(ELEVENLABS_VOICES_URL, {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`voices_${res.status}`);
    return readVoicesFromResponse(await res.json());
  } finally {
    clearTimeout(timer);
  }
}


export async function buildVoiceCatalog(input: {
  idsDaCredencial: string[];
  buscar: () => Promise<ProviderVoice[]>;
}): Promise<{ catalogo: ProviderVoice[]; veioDoProvedor: boolean }> {
  try {
    const fromProvider = await input.buscar();
    if (fromProvider.length > 0) return { catalogo: fromProvider, veioDoProvedor: true };
  } catch {
    // Silêncio deliberado: falha de listagem é rotina (chave sem permissão de
    // leitura, provedor fora), e a resposta certa é a lista de antes — não um
    // erro que apaga o campo onde a pessoa ia colar o id.
  }
  const seenItems = new Set<string>();
  const catalog: ProviderVoice[] = [];
  for (const id of input.idsDaCredencial) {
    if (typeof id !== "string" || id.trim() === "" || seenItems.has(id)) continue;
    seenItems.add(id);
    catalog.push({ id, nome: id, idioma: null });
  }
  return { catalogo: catalog, veioDoProvedor: false };
}
