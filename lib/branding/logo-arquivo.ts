/**
 * O que ENTRA no bucket de logos — decidido pelos BYTES, nunca pelo que o
 * cliente disse que mandou.
 */

import { caminhoBateComPrefixo } from "./logo";

/** Os dois tipos que o produto aceita como logo. */
export type TipoDeLogo = "image/png" | "image/jpeg";

/** Quantos bytes bastam para decidir. */
const BYTES_PARA_FAREJAR = 1024;

/** `89 50 4E 47 0D 0A 1A 0A` — a assinatura do PNG (RFC 2083 §3.1). */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** `FF D8 FF` — SOI + o primeiro marcador de um JFIF/EXIF. */
const JPEG = [0xff, 0xd8, 0xff] as const;

function comecaCom(bytes: Uint8Array, assinatura: readonly number[]): boolean {
  if (bytes.length < assinatura.length) return false;
  return assinatura.every((b, i) => bytes[i] === b);
}

/** O tipo REAL do arquivo, pela assinatura. `null` = não é PNG nem JPEG. */
export function farejarTipo(bytes: Uint8Array): TipoDeLogo | null {
  if (comecaCom(bytes, PNG)) return "image/png";
  if (comecaCom(bytes, JPEG)) return "image/jpeg";
  return null;
}

/** O arquivo PARECE SVG (ou qualquer XML/HTML que um navegador executaria). */
export function pareceSvg(bytes: Uint8Array): boolean {
  const janela = bytes.subarray(0, BYTES_PARA_FAREJAR);
  // `latin1` e não `utf-8`: aqui não se quer interpretar texto, só procurar uma
  // sequência ASCII. UTF-16 com BOM viraria mojibake em utf-8 e a busca falharia.
  let texto = "";
  for (const b of janela) texto += String.fromCharCode(b);
  return /<\s*svg[\s>]/i.test(texto) || /<\?xml/i.test(texto) || /<!doctype\s+svg/i.test(texto);
}

/** A extensão que cada tipo farejado grava no caminho. */
export function extensaoDe(tipo: TipoDeLogo): "png" | "jpg" {
  return tipo === "image/png" ? "png" : "jpg";
}

/**
 * Pode-se APAGAR este objeto? — a asserção sem a qual um admin de tenant apaga o
 * logo da instalação inteira.
 */
export function podeApagar(caminho: string | null | undefined, prefixo: string): boolean {
  const limpo = (caminho ?? "").trim();
  if (limpo.length === 0) return false;
  return caminhoBateComPrefixo(limpo, prefixo);
}
