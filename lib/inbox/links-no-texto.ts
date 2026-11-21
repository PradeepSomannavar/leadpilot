/** ENDEREÇO NO MEIO DO TEXTO — o que é link e o que é texto (#4576). */

/** Um pedaço do texto: literal, ou endereço já com o `href` resolvido. */
export interface ParteDoTexto {
  /** Exatamente o que estava escrito no corpo — nada é reescrito. */
  texto: string;
  /** Só existe quando o pedaço é endereço aceito (`http:`/`https:`). */
  href?: string;
}

/** TLDs que a forma solta aceita. Lista fechada de propósito (ver cabeçalho). */
const TLDS = [
  "com\\.br",
  "net\\.br",
  "org\\.br",
  "gov\\.br",
  "edu\\.br",
  "com",
  "net",
  "org",
  "gov",
  "edu",
  "mil",
  "int",
  "br",
  "io",
  "dev",
  "app",
  "co",
  "me",
  "tv",
  "info",
  "biz",
  "shop",
  "store",
  "site",
  "online",
  "tech",
  "cloud",
  "link",
  "bio",
  "art",
  "design",
  "pro",
  "ai",
  "xyz",
].join("|");

/** Candidato a endereço. As três alternativas estão em ordem de especificidade: */
const CANDIDATO = new RegExp(
  `(?:https?:\\/\\/|www\\.)[^\\s<>"'\`]+` +
    `|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLDS})(?![a-z0-9.-])` +
    `(?:[/?#][^\\s<>"'\`]*)?`,
  "gi",
);

/** Letra, número ou caractere de URL imediatamente antes: não é início de link. */
const COLA_NA_FRENTE = /[\p{L}\p{N}_@/.-]/u;

/** Pontuação que fecha a frase e não faz parte do endereço. */
const PONTUACAO_FINAL = ".,;:!?…\"'”’»";

/** Par de fechamento → abertura correspondente (parêntese balanceado fica). */
const PARES: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function contar(texto: string, alvo: string): number {
  let total = 0;
  for (const c of texto) if (c === alvo) total++;
  return total;
}

/** Devolve o endereço sem a pontuação que pertence à FRASE, não a ele: */
function semPontuacaoDaFrase(bruto: string): string {
  let fim = bruto.length;
  while (fim > 0) {
    const ultimo = bruto[fim - 1]!;
    if (PONTUACAO_FINAL.includes(ultimo)) {
      fim--;
      continue;
    }
    const abre = PARES[ultimo];
    if (abre) {
      const dentro = bruto.slice(0, fim);
      if (contar(dentro, ultimo) > contar(dentro, abre)) {
        fim--;
        continue;
      }
    }
    break;
  }
  return bruto.slice(0, fim);
}

/** `href` do endereço, ou `null` quando ele não é navegável. */
export function hrefDoEndereco(endereco: string): string | null {
  const comEsquema =
    /^(?:www\.|[a-z0-9-]+\.)/i.test(endereco) && !/^https?:\/\//i.test(endereco)
      ? `https://${endereco}`
      : endereco;
  let url: URL;
  try {
    url = new URL(comEsquema);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // `https://` sozinho, `https://` + espaço: host sem ponto não é endereço.
  if (!url.hostname.includes(".") || url.hostname.startsWith(".") || url.hostname.endsWith(".")) {
    return null;
  }
  return comEsquema;
}

/**
 * Parte o texto em pedaços de texto e endereços. O que não é endereço sai
 * intacto e na ordem original;
 */
export function partesComLinks(texto: string): ParteDoTexto[] {
  if (!texto) return [];
  const partes: ParteDoTexto[] = [];
  let cursor = 0;

  for (const achado of texto.matchAll(CANDIDATO)) {
    const inicio = achado.index ?? 0;
    const antes = inicio > 0 ? texto[inicio - 1]! : "";
    // Endereço colado a uma palavra (`xhttps://…`) é texto, não link.
    if (antes && COLA_NA_FRENTE.test(antes)) continue;

    const endereco = semPontuacaoDaFrase(achado[0]);
    const href = hrefDoEndereco(endereco);
    if (!href) continue;

    if (inicio > cursor) partes.push({ texto: texto.slice(cursor, inicio) });
    partes.push({ texto: endereco, href });
    cursor = inicio + endereco.length;
  }

  if (cursor < texto.length) partes.push({ texto: texto.slice(cursor) });
  return partes;
}
