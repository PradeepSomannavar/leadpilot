/** O CAMPO PERSONALIZADO DE MOEDA (`type: "currency"`) — na moeda da ORGANIZAÇÃO. */
import { formatValorDoNegocio, parseReaisToCents, simboloDaMoeda } from "@/lib/money";

/** O valor guardado (`1250.5`), escrito na moeda: « R$ 1.250,50 », « 1250,50 € ». */
export function valorDoCampoDeMoeda(valor: number, moeda: string): string {
  // A régua do negócio (×100 em qualquer moeda) é a que `formatValorDoNegocio` lê.
  return formatValorDoNegocio(Math.round(valor * 100), moeda);
}

/** O exemplo do campo vazio: « R$ 0,00 », « 0,00 € ». */
export function exemploDoCampoDeMoeda(moeda: string, valor = 0): string {
  return valorDoCampoDeMoeda(valor, moeda);
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * O que se digitou, sem o símbolo e o código da moeda da organização (« R$ »,
 * « € », « EUR »), onde quer que estejam, e sem espaço nenhum.
 */
export function semAMoeda(texto: string, moeda: string): string {
  let simbolo: string;
  try {
    simbolo = simboloDaMoeda(moeda);
  } catch {
    // Moeda que o `Intl` recusa: fica só o código.
    simbolo = moeda;
  }
  const marcas = [...new Set([simbolo, moeda].filter((marca) => marca.length > 0))];
  let resto = texto;
  for (const marca of marcas) resto = resto.replace(new RegExp(escaparRegex(marca), "giu"), "");
  return resto.replace(/\s/g, "");
}

/** O que se digitou, em centavos (×100) — ou `null` quando não é um número. */
export function lerCampoDeMoeda(texto: string, moeda: string): number | null {
  // ⚠️ A moeda vai ADIANTE (#3331): sem ela o parser lia `1,300` de uma
  // organização em dólar como 1,30 — a moeda chegava até aqui só para tirar o …
  return parseReaisToCents(semAMoeda(texto, moeda), moeda);
}
