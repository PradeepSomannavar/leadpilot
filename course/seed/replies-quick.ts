import { deflateSync } from "node:zlib";

import { type Context, assertNoError } from "../seed-demo";

const id = (n: number) => `a1a1e000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FILE_IMAGE = "a1a1e100-0000-4000-8000-000000000001.png";
const FILE_AUDIO = "a1a1e100-0000-4000-8000-000000000002.wav";

function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function block(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}
const SOURCE: Record<string, string[]> = {
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
};
function cardPng() {
  const L = 240, A = 160;
  const GREEN = [47, 125, 109], WHITE = [255, 255, 255], GRAY = [170, 176, 174];
  const px = Array.from({ length: A }, (_, y) => Array.from({ length: L }, () => (y < 40 ? GREEN : WHITE)));
  const write = (text: string, y0: number, scale: number, color: number[]) => {
    const width = text.length * 6 * scale - scale;
    let x0 = Math.round((L - width) / 2);
    for (const letter of text) {
      SOURCE[letter]?.forEach((row, gy) =>
        [...row].forEach((b, gx) => {
          if (b !== "1") return;
          for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) px[y0 + gy * scale + dy]![x0 + gx * scale + dx] = color;
        }),
      );
      x0 += 6 * scale;
    }
  };
  write("CLINICA", 13, 2, WHITE);
  write("BEM VIVER", 58, 3, GREEN);
  for (const [y, w] of [[104, 140], [118, 110], [132, 124]] as const)
    for (let x = (L - w) / 2; x < (L + w) / 2; x++) for (let dy = 0; dy < 5; dy++) px[y + dy]![x] = GRAY;
  const rows = px.map((row) => {
    const b = Buffer.alloc(1 + L * 3);
    row.forEach((color, x) => b.set(color, 1 + x * 3));
    return b;
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(L, 0);
  ihdr.writeUInt32BE(A, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    block("IHDR", ihdr),
    block("IDAT", deflateSync(Buffer.concat(rows))),
    block("IEND", Buffer.alloc(0)),
  ]);
}
function silenceWav() {
  const n = 8000, h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + n, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(8000, 24); h.writeUInt32LE(8000, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34);
  h.write("data", 36); h.writeUInt32LE(n, 40);
  return Buffer.concat([h, Buffer.alloc(n, 0x80)]);
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  const ids = [1, 2, 3, 4].map(id);
  assertNoError(await db.from("message_templates").delete().eq("organization_id", org).in("id", ids), "limpar respostas do módulo");

  const image = cardPng(), audio = silenceWav();
  const path = (file: string, n: number) => `${org}/templates/${id(n)}/${file}`;
  for (const [file, n, bytes, type] of [[FILE_IMAGE, 3, image, "image/png"], [FILE_AUDIO, 4, audio, "audio/wav"]] as const) {
    assertNoError(await db.storage.from("whatsapp-media").upload(path(file, n), bytes, { contentType: type, upsert: true }), `subir ${file}`);
  }

  assertNoError(await db.from("message_templates").insert([
    {
      id: id(1), owner_user_id: person.helena, sort_order: 1000, title: "Confirmação de consulta", shortcut: "confirma",
      body: "Oi, {{primeiro_nome}}! Passando para confirmar sua consulta de amanhã. Posso manter o horário?",
    },
    {
      id: id(3), owner_user_id: null, sort_order: 3000, title: "Cartão da clínica", shortcut: "cartao",
      body: "Que bom ter você com a gente, {{primeiro_nome}}! Segue o cartão da Clínica Bem Viver.",
      media: [{ storage_path: path(FILE_IMAGE, 3), media_mime: "image/png", media_size_bytes: image.length }],
    },
    {
      id: id(4), owner_user_id: null, sort_order: 4000, title: "Orientações da fisioterapia", shortcut: null, body: "",
      media: [{ storage_path: path(FILE_AUDIO, 4), media_mime: "audio/wav", media_size_bytes: audio.length }],
    },
  ].map((t) => ({ media: [], ...t, organization_id: org, created_by_user_id: t.owner_user_id ?? person.helena }))), "respostas do módulo");
}
