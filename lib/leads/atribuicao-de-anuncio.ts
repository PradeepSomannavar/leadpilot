/** Atribuição de anúncio — de qual campanha um contato veio. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export type PlataformaDeAnuncio = "meta_ads" | "google_ads";

/** Vocabulário fechado compartilhado pela captura e pela limpeza do primeiro toque. */
export const CHAVES_DE_METADADOS_DA_CAMPANHA = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_adset",
  "utm_ad",
  "utm_term",
  "utm_content",
  "utm_placement",
  "google_campaign_id",
  "google_adgroup_id",
  "google_ad_id",
  "google_customer_id",
] as const;

export interface AtribuicaoDeAnuncio {
  plataforma: PlataformaDeAnuncio;
  /**
   * O CLIQUE que abriu a conversa — `ctwa_clid` no clique-pro-WhatsApp, e
   * `fbclid`/`gclid` no lead que chega por formulário (#2317).
   */
  sourceId: string | null;
  /** O ANÚNCIO, que não é o clique. */
  adId: string | null;
  /** Título/headline do anúncio, quando o payload o traz. */
  titulo: string | null;
  corpo: string | null;
  sourceUrl: string | null;
  /**
   * A imagem do anúncio, quando o payload a traz. Opcional porque nem todo
   * extrator a conhece; quem não traz fica sem miniatura, nunca sem atribuição.
   */
  miniatura?: string | null;
  /** Campos de campanha normalizados, sem copiar o query/payload bruto para o topo. */
  metadadosDaCampanha?: Partial<Record<(typeof CHAVES_DE_METADADOS_DA_CAMPANHA)[number], string>>;
  /** Payload de onde isto foi extraído — nunca descartado, é a prova. */
  bruto: Record<string, unknown>;
  /**
   * A identidade do NAVEGADOR, presente quando o clique foi capturado na
   * PÁGINA (formulário) e não no `referral` de uma conversa (#2317).
   */
  identidadeDoNavegador?: {
    fbc: string | null;
    fbp: string | null;
  };
}

export type Bruto = Record<string, unknown>;
export const obj = (v: unknown): Bruto | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Bruto) : null;
export const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;

/**
 * Só `https:`. O endereço vem de fora (o payload do anúncio) e vai parar num
 * `href` e num `src` da inbox:
 */
export function urlSegura(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}

/** O anúncio de UMA mensagem — o que fica em `messages.metadata.anuncio`. */
export interface AnuncioDaMensagem {
  titulo: string | null;
  texto: string | null;
  ad_id: string | null;
  /** Link do anúncio (o `source_url` do clique), só `https:`. */
  url?: string | null;
  /** Imagem do anúncio, só `https:`. A da Meta expira dias depois. */
  miniatura?: string | null;
}

/**
 * O pedaço de `metadata` que a ingestão espalha no INSERT da mensagem —
 * `{ anuncio }` quando a mensagem veio de um anúncio reconhecido, `{}` quando …
 */
export function metadataDoAnuncio(atribuicao: AtribuicaoDeAnuncio | null): {
  anuncio?: AnuncioDaMensagem;
} {
  if (!atribuicao) return {};
  const anuncio: AnuncioDaMensagem = {
    titulo: atribuicao.titulo,
    texto: atribuicao.corpo,
    ad_id: atribuicao.adId,
  };
  // Sem título, texto nem id não há o que comparar nem o que mostrar: o clique
  // sozinho identifica uma pessoa, não um produto.
  if (!anuncio.titulo && !anuncio.texto && !anuncio.ad_id) return {};
  const url = urlSegura(atribuicao.sourceUrl);
  const miniatura = urlSegura(atribuicao.miniatura);
  if (url) anuncio.url = url;
  if (miniatura) anuncio.miniatura = miniatura;
  return { anuncio };
}

/** Lê `metadata.anuncio` de volta — sem confiar na forma. */
export function lerAnuncioDaMensagem(v: unknown): AnuncioDaMensagem | null {
  const a = obj(v);
  if (!a) return null;
  const anuncio = { titulo: str(a.titulo), texto: str(a.texto), ad_id: str(a.ad_id) };
  if (!anuncio.titulo && !anuncio.texto && !anuncio.ad_id) return null;
  return { ...anuncio, url: urlSegura(a.url), miniatura: urlSegura(a.miniatura) };
}

/**
 * O mesmo anúncio: o mesmo `ad_id`, ou — sem id comparável — o mesmo título e
 * texto. Ids diferentes com o MESMO texto também contam como iguais:
 */
export function mesmoAnuncio(a: AnuncioDaMensagem, b: AnuncioDaMensagem): boolean {
  if (a.ad_id && b.ad_id && a.ad_id === b.ad_id) return true;
  const igual = (x: string | null, y: string | null) => (x?.trim() || null) === (y?.trim() || null);
  return igual(a.titulo, b.titulo) && igual(a.texto, b.texto);
}

/** O anúncio de PRIMEIRO TOQUE do contato, como a inbox o mostra. */
export interface AnuncioDoContato extends AnuncioDaMensagem {
  /** Quando o clique foi gravado no contato (ISO). */
  capturado_em: string | null;
}

/**
 * Lê o anúncio gravado em `contacts.source_metadata` por
 * `estamparAtribuicaoDoContato` — sem confiar na forma, como a irmã acima.
 */
export function lerAnuncioDoContato(sourceMetadata: unknown): AnuncioDoContato | null {
  const m = obj(sourceMetadata);
  if (!m || !str(m.ad_platform)) return null;
  const titulo = str(m.ad_title);
  const texto = str(m.ad_body);
  const ad_id = str(m.ad_id);
  const url = urlSegura(m.ad_source_url);
  if (!titulo && !texto && !ad_id && !url) return null;
  const cru = obj(m.ad_raw);
  const miniatura =
    urlSegura(m.ad_thumbnail_url) ?? urlSegura(cru?.thumbnail_url) ?? urlSegura(cru?.thumbnailUrl);
  return { titulo, texto, ad_id, url, miniatura, capturado_em: str(m.ad_captured_at) };
}

/** Formato comum para a estampa do contato e o retrato do negócio novo. */
export function metadadosDaAtribuicao(atribuicao: AtribuicaoDeAnuncio): Record<string, unknown> {
  return {
    // A RPC faz merge. Sem limpar os campos ausentes, um cadastro importado
    // sem ad_platform misturaria a campanha anterior com o clique provado.
    ...(atribuicao.plataforma === "google_ads" && atribuicao.metadadosDaCampanha
      ? Object.fromEntries(CHAVES_DE_METADADOS_DA_CAMPANHA.map((chave) => [chave, null]))
      : {}),
    ...atribuicao.metadadosDaCampanha,
    // A marca de navegador da Meta tem precedência na leitura da conversão.
    // Ela não pode sobreviver ao primeiro toque provado de outra plataforma.
    ...(atribuicao.plataforma === "google_ads"
      ? { ad_click_source: null, fbc: null, fbp: null }
      : {}),
    ad_platform: atribuicao.plataforma,
    ad_source_id: atribuicao.sourceId,
    // O formulário grava o clique que a landing page capturou.
    ...(atribuicao.plataforma === "meta_ads" && atribuicao.identidadeDoNavegador
      ? {
          ad_click_source: "site",
          ...(atribuicao.identidadeDoNavegador.fbc
            ? { fbc: atribuicao.identidadeDoNavegador.fbc }
            : {}),
          ...(atribuicao.identidadeDoNavegador.fbp
            ? { fbp: atribuicao.identidadeDoNavegador.fbp }
            : {}),
        }
      : {}),
    ad_id: atribuicao.adId,
    ad_title: atribuicao.titulo,
    ad_body: atribuicao.corpo,
    ad_source_url: atribuicao.sourceUrl,
    ad_thumbnail_url: atribuicao.miniatura ?? null,
    ad_raw: atribuicao.bruto,
    ad_captured_at: new Date().toISOString(),
  };
}

/** Primeiro toque no contato; o mesmo formato alimenta o nascimento do negócio. */
export async function estamparAtribuicaoDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  atribuicao: AtribuicaoDeAnuncio,
): Promise<void> {
  const { error } = await admin.rpc(
    "fn_estampar_atribuicao_de_anuncio" as never,
    {
      p_org: organizationId,
      p_contact: contactId,
      p_platform: atribuicao.plataforma,
      p_metadata: metadadosDaAtribuicao(atribuicao),
    } as never,
  );

  if (error) {
    // `logger.error`, não `console.error`: o DoD proíbe console em código
    // mergeado, e um erro que só existe no stdout do contêiner não chega a …
    logger.error("[atribuicao-de-anuncio] falha ao estampar contato", {
      contact_id: contactId,
      plataforma: atribuicao.plataforma,
      detail: error.message.slice(0, 200),
    });
  }
}
