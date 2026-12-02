

import { caminhoBateComPrefixo } from "./logo";


export type TipoDeLogo = "image/png" | "image/jpeg";


const SNIFF_BYTES = 1024;


const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;


const JPEG = [0xff, 0xd8, 0xff] as const;

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((b, i) => bytes[i] === b);
}


export function farejarTipo(bytes: Uint8Array): TipoDeLogo | null {
  if (startsWith(bytes, PNG)) return "image/png";
  if (startsWith(bytes, JPEG)) return "image/jpeg";
  return null;
}


export function pareceSvg(bytes: Uint8Array): boolean {
  const window = bytes.subarray(0, SNIFF_BYTES);


  let text = "";
  for (const b of window) text += String.fromCharCode(b);
  return /<\s*svg[\s>]/i.test(text) || /<\?xml/i.test(text) || /<!doctype\s+svg/i.test(text);
}


export function extensaoDe(type: TipoDeLogo): "png" | "jpg" {
  return type === "image/png" ? "png" : "jpg";
}


export function podeApagar(path: string | null | undefined, prefix: string): boolean {
  const clean = (path ?? "").trim();
  if (clean.length === 0) return false;
  return caminhoBateComPrefixo(clean, prefix);
}
