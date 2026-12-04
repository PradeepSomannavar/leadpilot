


export const ORIGEM_AGENDA_DO_CELULAR = "whatsapp_agenda";


const KEYS_OF_SOURCE = ["utm_source", "ad_platform"] as const;

export interface OrigemDoContato {

  origem: string;

  googleAds: boolean;
  contaGoogle: string | null;
  palavraChave: string | null;
  campanha: string | null;
  conjunto: string | null;
  anuncio: string | null;
  posicionamento: string | null;

  semPosicionamentoDeAnuncio: boolean;

  inferidaPorHorario: boolean;
}


function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function first(
  metadata: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = text(metadata[key]);
    if (value) return value;
  }
  return null;
}

function labelWithId(label: string | null, id: string | null): string | null {
  if (label && id && label !== id) return `${label} (${id})`;
  return label ?? id;
}

export function origemDoContato(
  metadata: Record<string, unknown> | null | undefined,
  source: string,
): OrigemDoContato {
  const meta = metadata && typeof metadata === "object" ? metadata : {};
  const positioning = first(meta, ["utm_placement"]);



  const platform = text(meta.ad_platform);
  const ofAd = platform !== null && platform !== "site";
  const googleAds = (platform ?? source) === "google_ads";
  const campaign = first(meta, ["utm_campaign", "campaign_name"]);
  const set = first(meta, ["utm_adset", "adset_name"]);
  const ad = first(meta, ["utm_ad", "ad_name", "ad_title"]);

  return {
    origem: googleAds ? "google_ads" : first(meta, KEYS_OF_SOURCE) ?? source,
    googleAds,
    contaGoogle: googleAds ? text(meta.google_customer_id) : null,
    palavraChave: googleAds ? text(meta.utm_term) : null,
    campanha: googleAds ? labelWithId(text(meta.utm_campaign), text(meta.google_campaign_id)) : campaign,
    conjunto: googleAds ? labelWithId(text(meta.utm_adset), text(meta.google_adgroup_id)) : set,
    anuncio: googleAds
      ? labelWithId(first(meta, ["utm_ad", "utm_content"]), text(meta.google_ad_id))
      : ad,
    posicionamento: positioning,
    semPosicionamentoDeAnuncio: ofAd && !googleAds && positioning === null,
    inferidaPorHorario: meta.origem_inferida_por === "horario",
  };
}
