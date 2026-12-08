import { deflateSync } from "node:zlib";

import { type Context, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const productId = (n: number) => `d1070000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const photoId = (n: number) => `d1070100-0000-4000-8000-${String(n).padStart(12, "0")}`;

const CREATED_IN_LESSONS = ["FIS-FAIXA"];


function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function block(type: string, dataLocal: Buffer) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), dataLocal]);
  const size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(dataLocal.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}
const SOURCE: Record<string, string[]> = {
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
};
type Color = readonly [number, number, number];

function wheyJarPng(front: boolean) {
  const L = 360, A = 360;
  const BACKGROUND: Color = front ? [244, 240, 232] : [236, 241, 238];
  const JAR: Color = [252, 252, 250], OUTLINE: Color = [196, 200, 198];
  const LID: Color = [47, 125, 109], LABEL: Color = [233, 199, 128], WHITE: Color = [255, 255, 255];
  const GRAY: Color = [150, 156, 154], SHADOW: Color = front ? [226, 221, 211] : [218, 225, 221];
  const px: Color[][] = Array.from({ length: A }, () => Array.from({ length: L }, () => BACKGROUND));
  const rectangle = (x0: number, y0: number, x1: number, y1: number, color: Color, radius = 0) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const dx = Math.max(x0 + radius - x, 0, x - (x1 - 1 - radius));
        const dy = Math.max(y0 + radius - y, 0, y - (y1 - 1 - radius));
        if (dx * dx + dy * dy <= radius * radius) px[y]![x] = color;
      }
  };
  rectangle(96, 300, 264, 318, SHADOW, 9);
  rectangle(98, 112, 262, 306, OUTLINE, 18);
  rectangle(101, 115, 259, 303, JAR, 16);
  rectangle(108, 70, 252, 118, LID, 8);
  rectangle(101, 160, 259, 262, LABEL);
  if (front) {
    const scale = 6, text = "WHEY";
    let x0 = Math.round((L - (text.length * 6 * scale - scale)) / 2);
    for (const letter of text) {
      SOURCE[letter]?.forEach((row, gy) =>
        [...row].forEach((b, gx) => {
          if (b === "1") rectangle(x0 + gx * scale, 190 + gy * scale, x0 + (gx + 1) * scale, 190 + (gy + 1) * scale, WHITE);
        }),
      );
      x0 += 6 * scale;
    }
  } else {
    rectangle(120, 172, 240, 250, WHITE, 4);
    for (let i = 0; i < 6; i++) rectangle(130, 182 + i * 11, i % 2 ? 200 : 228, 186 + i * 11, GRAY);
  }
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


type Item = {
  n: number;
  codigo: string;
  nome: string;
  descricao?: string;
  marca?: string;
  categoria: string;
  preco: number;
  custo?: number;
  estoque: number | null;
  ativo?: boolean;
};

const CATALOG: Item[] = [
  {
    n: 1, codigo: "FIS-AVAL", nome: "Avaliação fisioterapêutica", categoria: "Fisioterapia", preco: 180, estoque: null,
    descricao: "Primeira consulta com o fisioterapeuta, com testes de postura e de movimento. Dura cerca de 50 minutos.",
  },
  {
    n: 2, codigo: "NUT-CONS", nome: "Consulta nutricional", categoria: "Nutrição", preco: 280, estoque: null,
    descricao: "Consulta com a nutricionista, com avaliação do corpo e plano alimentar. O retorno em 30 dias está incluso.",
  },
  {
    n: 3, codigo: "ODO-ESC", nome: "Escova dental ortodôntica", marca: "OralMax", categoria: "Odontologia",
    preco: 24.9, custo: 11, estoque: 30,
    descricao: "Cerdas macias e ponta em V, para quem usa aparelho fixo. Vem com capa de viagem.",
  },
  {
    n: 4, codigo: "ODO-CLAR", nome: "Kit de clareamento dental caseiro", marca: "BrancoSorriso", categoria: "Odontologia",
    preco: 349, custo: 190, estoque: 6,
    descricao: "Moldeiras feitas sob medida e gel clareador para 3 semanas. A entrega é feita na consulta com o dentista.",
  },
  {
    n: 5, codigo: "PIL-10", nome: "Pacote 10 sessões de pilates", categoria: "Pilates", preco: 890, estoque: null,
    descricao: "Dez aulas de pilates em aparelhos, em turmas de até 3 pessoas. Vale por 60 dias.",
  },
  {
    n: 6, codigo: "FIS-PALM", nome: "Palmilha ortopédica sob medida", categoria: "Fisioterapia", preco: 420, custo: 210, estoque: null,
    descricao: "Feita sob encomenda depois da avaliação da pisada. Fica pronta em 15 dias.",
  },
  {
    n: 7, codigo: "NUT-WHEY", nome: "Whey protein baunilha 900 g", marca: "NutriVida", categoria: "Suplementos",
    preco: 189.9, custo: 120, estoque: 12,
    descricao: "Proteína do soro do leite, sabor baunilha. Pote com 30 doses de 30 g.",
  },
  {
    n: 8, codigo: "NUT-OMEGA3", nome: "Suplemento de ômega 3 com 120 cápsulas", marca: "NutriVida", categoria: "Suplementos",
    preco: 89.9, custo: 52, estoque: 0,
  },
  {
    n: 9, codigo: "FIS-BOLA", nome: "Bola suíça 65 cm", marca: "MoveFit", categoria: "Fisioterapia",
    preco: 129, custo: 70, estoque: 4, ativo: false,
  },
];

const WHEY_PHOTOS = [
  { arquivo: `${photoId(1)}.png`, frente: true },
  { arquivo: `${photoId(2)}.png`, frente: false },
];

const cents = (reais: number) => Math.round(reais * 100);

export async function seed(c: Context) {
  const { db, org } = c;

  const { data: organization } = await db.from("organizations").select("currency").eq("id", org).maybeSingle();
  const currency = (organization as { currency?: string | null } | null)?.currency || "BRL";

  assertNoError(
    await db.from("catalog_products").delete().eq("organization_id", org).in("id", CATALOG.map((p) => productId(p.n))),
    "limpar produtos do módulo",
  );
  assertNoError(
    await db.from("catalog_products").delete().eq("organization_id", org).in("codigo", CREATED_IN_LESSONS),
    "limpar produtos criados nas lições",
  );

  const whey = productId(7);
  const photoPath = (file: string) => `${org}/${whey}/${file}`;
  for (const { arquivo: file, frente: front } of WHEY_PHOTOS) {
    assertNoError(
      await db.storage
        .from("catalog-photos")
        .upload(photoPath(file), wheyJarPng(front), { contentType: "image/png", upsert: true }),
      `subir a foto ${file}`,
    );
  }

  assertNoError(
    await db.from("catalog_products").insert(
      CATALOG.map((p) => ({
        id: productId(p.n),
        organization_id: org,
        codigo: p.codigo,
        nome: demo(p.nome),
        descricao: p.descricao ? demo(p.descricao) : null,
        marca: p.marca ? demo(p.marca) : null,
        categoria: demo(p.categoria),
        preco_cents: cents(p.preco),
        moeda: currency,
        custo_cents: p.custo === undefined ? null : cents(p.custo),
        controla_estoque: p.estoque !== null,
        quantidade: p.estoque ?? 0,
        ativo: p.ativo ?? true,
        origem: "manual",
        fotos: p.n === 7 ? WHEY_PHOTOS.map((f) => photoPath(f.arquivo)) : [],
      })),
    ),
    "produtos do módulo",
  );
}
