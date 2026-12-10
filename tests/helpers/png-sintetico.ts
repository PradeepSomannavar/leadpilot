import { deflateSync, inflateSync } from "node:zlib";

import type { Box, AdjustmentEngine } from "@/lib/branding/logo-adjustment";

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const TABLE_CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (TABLE_CRC[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function concatenar(pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = pieces.reduce((sum, p) => sum + p.length, 0);
  const saida = new Uint8Array(total);
  let offset = 0;
  for (const p of pieces) {
    saida.set(p, offset);
    offset += p.length;
  }
  return saida;
}

function chunk(type: string, date: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + date.length);
  for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
  body.set(date, 4);
  const saida = new Uint8Array(4 + body.length + 4);
  const view = new DataView(saida.buffer);
  view.setUint32(0, date.length);
  saida.set(body, 4);
  view.setUint32(4 + body.length, crc32(body));
  return saida;
}

export function buildPng(
  width: number,
  height: number,
  rgba: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (rgba.length !== width * height * 4) {
    throw new Error(
      `rgba tem ${rgba.length} bytes; ${width}×${height}×4 pede ${width * height * 4}`,
    );
  }
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const origem = y * width * 4;
    const destination = y * (1 + width * 4);
    raw[destination] = 0;
    raw.set(rgba.subarray(origem, origem + width * 4), destination + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = new Uint8Array(deflateSync(raw, { level: 6 }));
  return concatenar([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

export interface DecodedPng {
  readonly largura: number;
  readonly altura: number;
  readonly rgba: Uint8Array;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function readPng(bytes: Uint8Array): DecodedPng {
  if (bytes.length < SIGNATURE.length || !SIGNATURE.every((b, i) => bytes[i] === b)) {
    throw new Error("não é PNG: assinatura ausente");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  const idats: Uint8Array[] = [];
  let post = SIGNATURE.length;
  while (post + 12 <= bytes.length) {
    const length = view.getUint32(post);
    const type = String.fromCharCode(
      bytes[post + 4] ?? 0,
      bytes[post + 5] ?? 0,
      bytes[post + 6] ?? 0,
      bytes[post + 7] ?? 0,
    );
    const date = bytes.subarray(post + 8, post + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(post + 8);
      height = view.getUint32(post + 12);
      const depth = bytes[post + 16];
      const color = bytes[post + 17];
      const interlacing = bytes[post + 20];
      if (depth !== 8 || color !== 6 || interlacing !== 0) {
        throw new Error(
          `PNG não suportado aqui: profundidade=${depth} cor=${color} entrelaçamento=${interlacing}`,
        );
      }
    } else if (type === "IDAT") {
      idats.push(date);
    } else if (type === "IEND") {
      break;
    }
    post += 12 + length;
  }
  if (width === 0 || height === 0 || idats.length === 0)
    throw new Error("PNG incompleto: falta IHDR ou IDAT");

  const step = width * 4;
  const raw = new Uint8Array(inflateSync(concatenar(idats)));
  if (raw.length !== height * (1 + step))
    throw new Error("IDAT não bate com as dimensões do IHDR");

  const saida = new Uint8Array(height * step);
  let previous = new Uint8Array(step);
  let row = new Uint8Array(step);
  for (let y = 0; y < height; y++) {
    const start = y * (1 + step);
    const filter = raw[start];
    row.set(raw.subarray(start + 1, start + 1 + step));
    switch (filter) {
      case 0:
        break;
      case 1:
        for (let i = 4; i < step; i++) row[i] = ((row[i] ?? 0) + (row[i - 4] ?? 0)) & 0xff;
        break;
      case 2:
        for (let i = 0; i < step; i++) row[i] = ((row[i] ?? 0) + (previous[i] ?? 0)) & 0xff;
        break;
      case 3:
        for (let i = 0; i < step; i++) {
          const left = i >= 4 ? (row[i - 4] ?? 0) : 0;
          row[i] = ((row[i] ?? 0) + ((left + (previous[i] ?? 0)) >> 1)) & 0xff;
        }
        break;
      case 4:
        for (let i = 0; i < step; i++) {
          const left = i >= 4 ? (row[i - 4] ?? 0) : 0;
          const canto = i >= 4 ? (previous[i - 4] ?? 0) : 0;
          row[i] = ((row[i] ?? 0) + paeth(left, previous[i] ?? 0, canto)) & 0xff;
        }
        break;
      default:
        throw new Error(`filtro de linha desconhecido: ${filter}`);
    }
    saida.set(row, y * step);
    [previous, row] = [row, previous];
  }
  return { largura: width, altura: height, rgba: saida };
}

function mulberry32(semente: number): () => number {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quantizedNoise(
  width: number,
  height: number,
  semente: number,
): Uint8Array<ArrayBuffer> {
  const sorteio = mulberry32(semente);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = Math.floor(sorteio() * 16) * 17;
  return rgba;
}

export function pureNoise(
  width: number,
  height: number,
  semente: number,
): Uint8Array<ArrayBuffer> {
  const sorteio = mulberry32(semente);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = Math.floor(sorteio() * 256);
  return rgba;
}

export function usableBox(png: DecodedPng): Box | null {
  let minX = png.largura;
  let minY = png.altura;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < png.altura; y++) {
    for (let x = 0; x < png.largura; x++) {
      if (png.rgba[(y * png.largura + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  if (minX === 0 && minY === 0 && maxX === png.largura - 1 && maxY === png.altura - 1) return null;
  return { x: minX, y: minY, largura: maxX - minX + 1, altura: maxY - minY + 1 };
}

function recortarEReduce(png: DecodedPng, target: { caixa: Box | null; escala: number }): Uint8Array {
  const origem = target.caixa ?? { x: 0, y: 0, largura: png.largura, altura: png.altura };
  const width = Math.max(1, Math.round(origem.largura * target.escala));
  const height = Math.max(1, Math.round(origem.altura * target.escala));
  const saida = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = origem.y + Math.min(origem.altura - 1, Math.floor((y * origem.altura) / height));
    for (let x = 0; x < width; x++) {
      const sx =
        origem.x + Math.min(origem.largura - 1, Math.floor((x * origem.largura) / width));
      const of = (sy * png.largura + sx) * 4;
      saida.set(png.rgba.subarray(of, of + 4), (y * width + x) * 4);
    }
  }
  return saida;
}

export const syntheticPngEngine: AdjustmentEngine = {
  async inspecionar(file: File) {
    const png = readPng(new Uint8Array(await file.arrayBuffer()));
    return { largura: png.largura, altura: png.altura, caixa: usableBox(png) };
  },
  async reencodar(file: File, target) {
    const png = readPng(new Uint8Array(await file.arrayBuffer()));
    const crop = recortarEReduce(png, target);
    return buildPng(
      Math.max(1, Math.round((target.caixa?.largura ?? png.largura) * target.escala)),
      Math.max(1, Math.round((target.caixa?.altura ?? png.altura) * target.escala)),
      crop,
    );
  },
};
