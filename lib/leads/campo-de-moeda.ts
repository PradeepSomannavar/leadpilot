
import { formatValorDoNegocio, parseReaisToCents, simboloDaMoeda } from "@/lib/money";


export function valorDoCampoDeMoeda(value: number, currency: string): string {

  return formatValorDoNegocio(Math.round(value * 100), currency);
}


export function exemploDoCampoDeMoeda(currency: string, value = 0): string {
  return valorDoCampoDeMoeda(value, currency);
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}


export function semAMoeda(text: string, currency: string): string {
  let symbol: string;
  try {
    symbol = simboloDaMoeda(currency);
  } catch {

    symbol = currency;
  }
  const brands = [...new Set([symbol, currency].filter((brand) => brand.length > 0))];
  let rest = text;
  for (const brand of brands) rest = rest.replace(new RegExp(escapeRegex(brand), "giu"), "");
  return rest.replace(/\s/g, "");
}


export function lerCampoDeMoeda(text: string, currency: string): number | null {


  return parseReaisToCents(semAMoeda(text, currency), currency);
}
