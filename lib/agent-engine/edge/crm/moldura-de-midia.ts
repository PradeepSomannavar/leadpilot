/**
 * A MOLDURA DA MÍDIA — o texto que embrulha a transcrição/descrição de uma mídia
 * do cliente antes de ela ir ao modelo, e o caminho de volta.
 */

/** Media noun by type for the derived-content frame. */
const MEDIA_NOUN: Record<string, string> = {
  image: 'an image',
  video: 'a video',
  audio: 'an audio',
  document: 'a document (PDF)',
  sticker: 'a sticker',
};

/** Short label a person reads in place of the frame, by media type. */
const ROTULO_PARA_QUEM_LE: Record<string, string> = {
  image: '[image]',
  video: '[video]',
  audio: '[audio]',
  document: '[document]',
  sticker: '[sticker]',
};

/** Como toda mídia enquadrada começa — `textoDoClienteNaUltimaMensagem` a reconhece por ela. */
export const INICIO_DA_MOLDURA_DE_MIDIA = '[Customer media:';

const PREFIXO_DA_LEGENDA = 'Customer\'s caption: ';
const PREFIXO_DO_CONTEUDO = 'Content: ';

/** Enquadra o derivado de mídia como PERCEPÇÃO do agente (Onda 3, ajuste pós-prova). */
export function frameMediaBody(type: string, caption: string | null, derived: string): string {
  const noun = MEDIA_NOUN[type] ?? 'a media file';
  const parts = [
    `${INICIO_DA_MOLDURA_DE_MIDIA} they sent ${noun} and the system has already processed the content for you. Treat the text below as if you had seen/heard it yourself — NEVER reply that you can't see/hear media. Comment on or use the content naturally.]`,
  ];
  if (caption && caption.trim() !== '') parts.push(`${PREFIXO_DA_LEGENDA}${caption.trim()}`);
  parts.push(`${PREFIXO_DO_CONTEUDO}${derived}`);
  return parts.join('\n');
}

/**
 * A foto no turno do agente que NÃO vê imagens (9108). Começa pela mesma moldura
 * de mídia, para nunca passar por texto que o cliente digitou …
 */
export const MARCADOR_IMAGEM_NAO_VISTA =
  `${INICIO_DA_MOLDURA_DE_MIDIA} they sent an image and you don't see images, so you don't know what it shows. NEVER describe or guess its content; if needed, ask them to tell you what they sent.]`;

/** O tipo de mídia que a primeira linha da moldura declara, ou `null`. */
function tipoDaMoldura(primeiraLinha: string): string | null {
  for (const [tipo, noun] of Object.entries(MEDIA_NOUN)) {
    if (primeiraLinha.includes(` they sent ${noun} `)) return tipo;
  }
  return null;
}

/**
 * O que a PESSOA deve ler de uma fala do cliente: a mesma string quando ela não
 * é mídia enquadrada; sem a instrução ao modelo quando é.
 */
export function falaDoClienteSemMoldura(texto: string): string {
  if (!texto.startsWith(INICIO_DA_MOLDURA_DE_MIDIA)) return texto;

  const fimDaPrimeiraLinha = texto.indexOf('\n');
  const primeiraLinha = fimDaPrimeiraLinha === -1 ? texto : texto.slice(0, fimDaPrimeiraLinha);
  const resto = fimDaPrimeiraLinha === -1 ? '' : texto.slice(fimDaPrimeiraLinha + 1);
  const tipo = tipoDaMoldura(primeiraLinha);
  const rotulo = (tipo !== null ? ROTULO_PARA_QUEM_LE[tipo] : undefined) ?? '[mídia]';

  // O conteúdo é sempre o ÚLTIMO bloco que a moldura escreve, e a legenda (se
  // houver) vem antes dele. Procurar o primeiro `\nConteúdo:
  const comQuebra = `\n${resto}`;
  const posConteudo = comQuebra.indexOf(`\n${PREFIXO_DO_CONTEUDO}`);
  const antesDoConteudo = posConteudo === -1 ? comQuebra : comQuebra.slice(0, posConteudo);
  const conteudo = posConteudo === -1 ? '' : comQuebra.slice(posConteudo + 1 + PREFIXO_DO_CONTEUDO.length);

  const posLegenda = antesDoConteudo.indexOf(`\n${PREFIXO_DA_LEGENDA}`);
  const legenda = posLegenda === -1 ? '' : antesDoConteudo.slice(posLegenda + 1 + PREFIXO_DA_LEGENDA.length);

  const fala = (tipo === 'audio' ? conteudo : legenda).trim();
  return fala === '' ? rotulo : `${rotulo} ${fala}`;
}
