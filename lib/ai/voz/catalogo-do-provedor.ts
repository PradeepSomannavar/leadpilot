
export interface VozDoProvedor {
  id: string;

  nome: string;

  idioma: string | null;
}

export interface RespostaDeVozes {
  voices?: Array<{
    voice_id?: string;
    name?: string;
    labels?: Record<string, unknown> | null;
    verified_languages?: Array<{ language?: string }> | null;
  }>;
}


export const TEMPO_MAXIMO_DO_CATALOGO_MS = 3500;

export const URL_DAS_VOZES_DA_ELEVENLABS = "https://api.elevenlabs.io/v1/voices";

function voiceLanguage(voice: NonNullable<RespostaDeVozes["voices"]>[number]): string | null {
  const label = voice.labels?.language;
  if (typeof label === "string" && label.trim() !== "") return label.trim();
  const verified = voice.verified_languages?.find((l) => typeof l?.language === "string" && l.language.trim() !== "");
  return verified?.language?.trim() || null;
}


export function lerVozesDaResposta(json: unknown): VozDoProvedor[] {
  const voices = (json as RespostaDeVozes | null)?.voices;
  if (!Array.isArray(voices)) return [];
  const seenItems = new Set<string>();
  const catalog: VozDoProvedor[] = [];
  for (const voice of voices) {
    const id = typeof voice?.voice_id === "string" ? voice.voice_id.trim() : "";
    if (id === "" || seenItems.has(id)) continue;
    seenItems.add(id);
    const name = typeof voice?.name === "string" && voice.name.trim() !== "" ? voice.name.trim() : id;
    catalog.push({ id, nome: name, idioma: voiceLanguage(voice) });
  }
  return catalog;
}


export async function listarVozesDoProvedor(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  maxDurationMs: number = TEMPO_MAXIMO_DO_CATALOGO_MS,
): Promise<VozDoProvedor[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), maxDurationMs);
  try {
    const res = await fetchImpl(URL_DAS_VOZES_DA_ELEVENLABS, {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`voices_${res.status}`);
    return lerVozesDaResposta(await res.json());
  } finally {
    clearTimeout(timer);
  }
}


export async function montarCatalogoDeVozes(input: {
  idsDaCredencial: string[];
  buscar: () => Promise<VozDoProvedor[]>;
}): Promise<{ catalogo: VozDoProvedor[]; veioDoProvedor: boolean }> {
  try {
    const fromProvider = await input.buscar();
    if (fromProvider.length > 0) return { catalogo: fromProvider, veioDoProvedor: true };
  } catch {
    // Silêncio deliberado: falha de listagem é rotina (chave sem permissão de
    // leitura, provedor fora), e a resposta certa é a lista de antes — não um
    // erro que apaga o campo onde a pessoa ia colar o id.
  }
  const seenItems = new Set<string>();
  const catalog: VozDoProvedor[] = [];
  for (const id of input.idsDaCredencial) {
    if (typeof id !== "string" || id.trim() === "" || seenItems.has(id)) continue;
    seenItems.add(id);
    catalog.push({ id, nome: id, idioma: null });
  }
  return { catalogo: catalog, veioDoProvedor: false };
}
