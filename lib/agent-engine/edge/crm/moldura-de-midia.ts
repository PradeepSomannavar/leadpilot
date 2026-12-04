

/** Media noun by type for the derived-content frame. */
const MEDIA_NOUN: Record<string, string> = {
  image: 'an image',
  video: 'a video',
  audio: 'an audio',
  document: 'a document (PDF)',
  sticker: 'a sticker',
};

/** Short label a person reads in place of the frame, by media type. */
const READER_LABEL: Record<string, string> = {
  image: '[image]',
  video: '[video]',
  audio: '[audio]',
  document: '[document]',
  sticker: '[sticker]',
};


export const INICIO_DA_MOLDURA_DE_MIDIA = '[Customer media:';

const CAPTION_PREFIX = 'Customer\'s caption: ';
const CONTENT_PREFIX = 'Content: ';


export function frameMediaBody(type: string, caption: string | null, derived: string): string {
  const noun = MEDIA_NOUN[type] ?? 'a media file';
  const parts = [
    `${INICIO_DA_MOLDURA_DE_MIDIA} they sent ${noun} and the system has already processed the content for you. Treat the text below as if you had seen/heard it yourself — NEVER reply that you can't see/hear media. Comment on or use the content naturally.]`,
  ];
  if (caption && caption.trim() !== '') parts.push(`${CAPTION_PREFIX}${caption.trim()}`);
  parts.push(`${CONTENT_PREFIX}${derived}`);
  return parts.join('\n');
}


export const MARCADOR_IMAGEM_NAO_VISTA =
  `${INICIO_DA_MOLDURA_DE_MIDIA} they sent an image and you don't see images, so you don't know what it shows. NEVER describe or guess its content; if needed, ask them to tell you what they sent.]`;


function frameType(firstLine: string): string | null {
  for (const [type, noun] of Object.entries(MEDIA_NOUN)) {
    if (firstLine.includes(` they sent ${noun} `)) return type;
  }
  return null;
}


export function falaDoClienteSemMoldura(text: string): string {
  if (!text.startsWith(INICIO_DA_MOLDURA_DE_MIDIA)) return text;

  const firstLineEnd = text.indexOf('\n');
  const firstLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  const rest = firstLineEnd === -1 ? '' : text.slice(firstLineEnd + 1);
  const type = frameType(firstLine);
  const label = (type !== null ? READER_LABEL[type] : undefined) ?? '[mídia]';



  const withBreak = `\n${rest}`;
  const contentPos = withBreak.indexOf(`\n${CONTENT_PREFIX}`);
  const beforeContent = contentPos === -1 ? withBreak : withBreak.slice(0, contentPos);
  const content = contentPos === -1 ? '' : withBreak.slice(contentPos + 1 + CONTENT_PREFIX.length);

  const captionPos = beforeContent.indexOf(`\n${CAPTION_PREFIX}`);
  const caption = captionPos === -1 ? '' : beforeContent.slice(captionPos + 1 + CAPTION_PREFIX.length);

  const speech = (type === 'audio' ? content : caption).trim();
  return speech === '' ? label : `${label} ${speech}`;
}
