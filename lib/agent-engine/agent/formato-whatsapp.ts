
export function formatarParaWhatsApp(text: string): string {
  let t = text;


  t = t.replace(/\\r\\n|\\n|\\r/g, '\n');



  t = t.replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, (_, title: string) => `*${title.replace(EMPHASIS_OF_TITLE, '$2')}*`);

  t = t.replace(BOLD_OF_MARKDOWN, '*$2*');


  t = t.replace(/[ \t]+\n/g, '\n');
  t = t.replace(/\n{3,}/g, '\n\n');

  return t.trim();
}



const OUTSIDE_BEFORE = String.raw`(?<![\p{L}\p{N}_*/?&=])`;
const OUTSIDE_AFTER = String.raw`(?![\p{L}\p{N}_*/]|[.?&=][\p{L}\p{N}])`;
const BOLD_OF_MARKDOWN = new RegExp(String.raw`${OUTSIDE_BEFORE}(\*\*|__)(?=\S)([^\n]+?)(?<=\S)\1${OUTSIDE_AFTER}`, 'gu');
const EMPHASIS_OF_TITLE = new RegExp(String.raw`${OUTSIDE_BEFORE}(\*\*|__|\*)(?=\S)([^\n]+?)(?<=\S)\1${OUTSIDE_AFTER}`, 'gu');
