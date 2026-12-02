


const MIME_BY_EXTENSION_OF_IMAGE = new Map<string, string>([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
]);

export type FormatoDeImagemPorUrl =
  | { ok: true; mime: string; extensao: string }
  | { ok: false; motivo: string };


export function formatoDeImagemPorUrl(raw: string): FormatoDeImagemPorUrl {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, motivo: 'url_invalida' };
  }
  const last = url.pathname.split('/').pop() ?? '';
  const point = last.lastIndexOf('.');
  const extension = point < 0 ? '' : last.slice(point + 1).toLowerCase();
  const mime = MIME_BY_EXTENSION_OF_IMAGE.get(extension);
  if (!mime) return { ok: false, motivo: 'extensao_nao_aceita' };
  return { ok: true, mime, extensao: extension };
}

/**
 * Host + caminho, sem query nem fragmento: é o que pode ir ao log. A query de
 * uma URL assinada leva token, e não entra em log.
 */
export function descreverSemQuery(rawLocal: string): string {
  try {
    const url = new URL(rawLocal);
    return `${url.host}${url.pathname}`;
  } catch {
    return '(invalid url)';
  }
}


export const FERRAMENTAS_QUE_TRAZEM_IMAGEM: ReadonlySet<string> = new Set([
  'crm_consultar_receita',
  'crm_query_external_data',
]);

const ADDRESS_ENTIRE = /^https?:\/\/\S+$/i;


function addressesIn(value: unknown): string[] {
  if (typeof value === 'string') {
    const text = value.trim();
    return ADDRESS_ENTIRE.test(text) ? [text] : [];
  }
  if (value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(addressesIn);
}


export function criarProcedenciaDeImagens() {
  const seen = new Set<string>();
  return {
    registrar(result: unknown, args: unknown) {
      const requested = new Set(addressesIn(args));
      for (const url of addressesIn(result)) if (!requested.has(url)) seen.add(url);
    },
    viu: (url: string) => seen.has(url),
  };
}
