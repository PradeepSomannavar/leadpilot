


export const REF_DO_AVISO = "catalog_feed_source";

export interface ResumoDaFonte {
  criados: number;
  atualizados: number;
  desativados: number;
  erros: number;
}

const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;


export function resumoDaFonte(raw: unknown): ResumoDaFonte | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    criados: count(r.criados),
    atualizados: count(r.atualizados),
    desativados: count(r.desativados),
    erros: count(r.erros),
  };
}


export interface FonteDoFeedNaTela {

  url: string;
  formato: "json" | "csv";

  ultimaLeitura: string | null;
  resumo: ResumoDaFonte | null;
  falhasSeguidas: number;
  ultimoErro: string | null;
}


export function urlMascarada(url: string): string {
  try {
    return `${new URL(url).host}/…`;
  } catch {
    return "…";
  }
}


export function fonteDoFeedNaTela(
  row: {
    url: string;
    formato: string;
    ultima_leitura_em: string | null;
    ultimo_resumo: unknown;
    falhas_seguidas: number;
    ultimo_erro: string | null;
  },
  options: { podeVerUrl: boolean; formatarData: (iso: string) => string },
): FonteDoFeedNaTela {
  return {
    url: options.podeVerUrl ? row.url : urlMascarada(row.url),
    formato: row.formato === "csv" ? "csv" : "json",
    ultimaLeitura: row.ultima_leitura_em ? options.formatarData(row.ultima_leitura_em) : null,
    resumo: resumoDaFonte(row.ultimo_resumo),
    falhasSeguidas: row.falhas_seguidas,
    ultimoErro: row.ultimo_erro,
  };
}
