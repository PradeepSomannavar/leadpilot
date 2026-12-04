/**
 * O TEXTO QUE O AGENTE ESCREVE NÃO É O TEXTO QUE SE FALA.
 *
 * A resposta do agente tem emoji, markdown e preço em `R$ 1.234,56` — lido em
 * voz alta por um TTS isso sai "asterisco asterisco promoção", "R cifrão mil
 * duzentos e trinta e quatro vírgula cinquenta e seis", ou pior, cada símbolo
 * soletrado. Esta função limpa o texto para FALAR, nunca o texto que vai para
 * a tela. O texto original fica na thread do CRM (`media_derived_text`), mas ao
 * CLIENTE sai só a nota de voz — não há mensagem de texto equivalente. Por isso
 * `textoParaFalar` devolve `null` (a resposta sai em texto) quando o áudio
 * perderia alguma coisa: um link, ou o fim de uma resposta longa.
 *
 * Pura e determinística de propósito: quem decide SE fala é outra camada (a
 * regra de `voz_quando`); esta decide só o COMO, e precisa ser testável sem
 * rede nem banco.
 */


const EMOJI = /\p{Extended_Pictographic}/gu;


const EMOJI_RESIDUE = /[\u{FE0F}\u{200D}]/gu;

const URL = /https?:\/\/\S+/gi;


const LINK_MARKDOWN = /\[([^\]]+)\]\(([^)]+)\)/g;

const BOLD = /\*\*([^*]+)\*\*/g;
const ASTERISK_ITALIC = /\*([^*]+)\*/g;
const UNDERSCORE_ITALIC = /_([^_]+)_/g;
const STRIKETHROUGH = /~~([^~]+)~~/g;
const INLINE_CODE = /`([^`]+)`/g;


const BRL_CURRENCY = /R\$\s?(\d+(?:\.\d{3})*)(?:,(\d{2}))?/g;

const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEN_TO_NINETEEN = [
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const HUNDREDS = [
  "", "one hundred", "two hundred", "three hundred", "four hundred", "five hundred",
  "six hundred", "seven hundred", "eight hundred", "nine hundred",
];


function groupOfThree(n: number): string {
  if (n === 0) return "";
  const parts: string[] = [];
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  if (hundred > 0) parts.push(HUNDREDS[hundred]!);
  if (rest > 0) {
    if (rest < 10) parts.push(UNITS[rest]!);
    else if (rest < 20) parts.push(TEN_TO_NINETEEN[rest - 10]!);
    else {
      const ten = Math.floor(rest / 10);
      const unit = rest % 10;
      parts.push(unit === 0 ? TENS[ten]! : `${TENS[ten]}-${UNITS[unit]}`);
    }
  }
  return parts.join(" ");
}


export function porExtenso(n: number): string {
  if (n === 0) return "zero";
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const unit = n % 1000;

  const parts: string[] = [];
  if (millions > 0) {
    parts.push(`${groupOfThree(millions)} million`);
  }
  if (thousands > 0) {
    parts.push(`${groupOfThree(thousands)} thousand`);
  }
  if (unit > 0) {
    parts.push(groupOfThree(unit));
  }
  return parts.join(" ");
}

function currencyInWords(integers: string, centsStr: string | undefined): string {
  const value = Number(integers.replace(/\./g, ""));
  const reais = value === 1 ? "one Brazilian real" : `${porExtenso(value)} Brazilian reals`;
  if (centsStr === undefined) return reais;
  const cents = Number(centsStr);
  if (cents === 0) return reais;
  const centsText = cents === 1 ? "one cent" : `${porExtenso(cents)} cents`;
  return `${reais} and ${centsText}`;
}


export const TETO_DE_CARACTERES_FALADOS = 600;


function truncate(text: string, cap: number): string {
  if (text.length <= cap) return text;
  const truncated = text.slice(0, cap);
  const lastSpace = truncated.lastIndexOf(" ");
  return (lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated).trim();
}


export function textoFalavel(text: string, cap: number = TETO_DE_CARACTERES_FALADOS): string {
  let t = text;
  t = t.replace(BRL_CURRENCY, (_m, integers: string, cents: string | undefined) =>
    currencyInWords(integers, cents),
  );
  t = t.replace(LINK_MARKDOWN, "$1");
  t = t.replace(URL, "");
  t = t.replace(BOLD, "$1");
  t = t.replace(ASTERISK_ITALIC, "$1");
  t = t.replace(UNDERSCORE_ITALIC, "$1");
  t = t.replace(STRIKETHROUGH, "$1");
  t = t.replace(INLINE_CODE, "$1");
  t = t.replace(EMOJI, "");
  t = t.replace(EMOJI_RESIDUE, "");
  t = t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return truncate(t, cap);
}


const HAS_LINK = /https?:\/\/\S|\[[^\]]+\]\([^)]+\)/i;


export function textoParaFalar(text: string): string | null {
  if (HAS_LINK.test(text)) return null;
  const spoken = textoFalavel(text, Infinity);
  if (spoken.length === 0 || spoken.length > TETO_DE_CARACTERES_FALADOS) return null;
  return spoken;
}
