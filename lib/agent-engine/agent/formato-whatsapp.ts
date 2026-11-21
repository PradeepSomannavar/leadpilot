/** O TEXTO DO MODELO NO FORMATO QUE O WHATSAPP ENTENDE. */
export function formatarParaWhatsApp(texto: string): string {
  let t = texto;

  // 1. Saltos de linha escapados viram saltos de verdade.
  t = t.replace(/\\r\\n|\\n|\\r/g, '\n');

  // 2. Markdown → WhatsApp. O título vem PRIMEIRO e sai sem a
  // ênfase de dentro:
  t = t.replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, (_, titulo: string) => `*${titulo.replace(ENFASE_DO_TITULO, '$2')}*`);
  // `__x__` é negrito no Markdown (CommonMark), por isso também vira `*x*`.
  t = t.replace(NEGRITO_DO_MARKDOWN, '*$2*');

  // 3. Espaços no fim da linha e mais de uma linha em branco seguida.
  t = t.replace(/[ \t]+\n/g, '\n');
  t = t.replace(/\n{3,}/g, '\n\n');

  return t.trim();
}

// Ênfase só conta quando o par abre e fecha FORA de palavra, de caminho e de
// parâmetro de link:
const FORA_ANTES = String.raw`(?<![\p{L}\p{N}_*/?&=])`;
const FORA_DEPOIS = String.raw`(?![\p{L}\p{N}_*/]|[.?&=][\p{L}\p{N}])`;
const NEGRITO_DO_MARKDOWN = new RegExp(String.raw`${FORA_ANTES}(\*\*|__)(?=\S)([^\n]+?)(?<=\S)\1${FORA_DEPOIS}`, 'gu');
const ENFASE_DO_TITULO = new RegExp(String.raw`${FORA_ANTES}(\*\*|__|\*)(?=\S)([^\n]+?)(?<=\S)\1${FORA_DEPOIS}`, 'gu');
