import catalogo from "./espanhol-demonstracao.json";
import { idiomaDaCaptura } from "./configuracao";

export function traducaoDaDemonstracao(text: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(catalogo, text)
    ? (catalogo as Readonly<Record<string, string>>)[text]
    : undefined;
}

export function textoDaDemonstracao(text: string): string {
  if (idiomaDaCaptura() === "pt-BR") return text;
  const translated = traducaoDaDemonstracao(text);
  if (translated !== undefined) return translated;
  if (
    !text.trim() ||
    /^[\d\s.,:/+()—–%-]+$/u.test(text) ||
    /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/u.test(text) ||
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(text)
  )
    return text;
  throw new Error(
    `texto demonstrativo sem tradução em espanhol; acrescente a entrada no catálogo do curso: ${JSON.stringify(text.slice(0, 120))}`,
  );
}
