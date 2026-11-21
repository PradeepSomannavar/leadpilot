/** OS QUATRO NÍVEIS DA ORIGEM, LIDOS DE UM JSONB QUE TEM DOIS VOCABULÁRIOS. */

/** `contacts.source` de quem entrou pelo "Sincronizar agenda do celular" (#2736). */
export const ORIGEM_AGENDA_DO_CELULAR = "whatsapp_agenda";

/** As chaves que respondem "de onde veio", antes de cair na coluna `source`. */
const CHAVES_DA_ORIGEM = ["utm_source", "ad_platform"] as const;

export interface OrigemDoContato {
  /** Nunca vazio: cai na coluna `source` do contato quando o jsonb não diz. */
  origem: string;
  /**
   * Os três níveis abaixo da origem, e o posicionamento. `null` quando o dado
   * não chegou — a ficha esconde a linha em vez de mostrar um travessão.
   */
  googleAds: boolean;
  contaGoogle: string | null;
  palavraChave: string | null;
  campanha: string | null;
  conjunto: string | null;
  anuncio: string | null;
  posicionamento: string | null;
  /** O contato veio de anúncio e o posicionamento não existe para ele. */
  semPosicionamentoDeAnuncio: boolean;
  /**
   * A origem foi DEDUZIDA pelo horário de um clique, não lida de um código no
   * texto:
   */
  inferidaPorHorario: boolean;
}

/** Texto não vazio, ou `null`. Número e booleano no jsonb não são rótulo. */
function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null;
}

function primeiro(
  metadata: Record<string, unknown>,
  chaves: readonly string[],
): string | null {
  for (const chave of chaves) {
    const valor = texto(metadata[chave]);
    if (valor) return valor;
  }
  return null;
}

function rotuloComId(rotulo: string | null, id: string | null): string | null {
  if (rotulo && id && rotulo !== id) return `${rotulo} (${id})`;
  return rotulo ?? id;
}

export function origemDoContato(
  metadata: Record<string, unknown> | null | undefined,
  source: string,
): OrigemDoContato {
  const meta = metadata && typeof metadata === "object" ? metadata : {};
  const posicionamento = primeiro(meta, ["utm_placement"]);

  // "Veio de anúncio" é o que a `fn_estampar_atribuicao_de_anuncio` carimbou, e
  // não a presença de UTM: `ad_platform:
  const plataforma = texto(meta.ad_platform);
  const deAnuncio = plataforma !== null && plataforma !== "site";
  const googleAds = (plataforma ?? source) === "google_ads";
  const campanha = primeiro(meta, ["utm_campaign", "campaign_name"]);
  const conjunto = primeiro(meta, ["utm_adset", "adset_name"]);
  const anuncio = primeiro(meta, ["utm_ad", "ad_name", "ad_title"]);

  return {
    origem: googleAds ? "google_ads" : primeiro(meta, CHAVES_DA_ORIGEM) ?? source,
    googleAds,
    contaGoogle: googleAds ? texto(meta.google_customer_id) : null,
    palavraChave: googleAds ? texto(meta.utm_term) : null,
    campanha: googleAds ? rotuloComId(texto(meta.utm_campaign), texto(meta.google_campaign_id)) : campanha,
    conjunto: googleAds ? rotuloComId(texto(meta.utm_adset), texto(meta.google_adgroup_id)) : conjunto,
    anuncio: googleAds
      ? rotuloComId(primeiro(meta, ["utm_ad", "utm_content"]), texto(meta.google_ad_id))
      : anuncio,
    posicionamento,
    semPosicionamentoDeAnuncio: deAnuncio && !googleAds && posicionamento === null,
    inferidaPorHorario: meta.origem_inferida_por === "horario",
  };
}
