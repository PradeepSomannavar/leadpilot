import { MAXIMO_DE_FOTOS } from "@/lib/catalogo/fotos";
import { parseCsv } from "@/lib/contacts/csv";
import { precoParaCentavos } from "@/lib/schemas/produtos";



export const FORMATOS_DO_FEED = ["json", "csv"] as const;
export type FormatoDoFeed = (typeof FORMATOS_DO_FEED)[number];


export const CAMPOS_DO_FEED = [
  "id_externo",
  "nome",
  "preco",
  "descricao",
  "fotos",
  "quantidade",
] as const;
export type CampoDoFeed = (typeof CAMPOS_DO_FEED)[number];


export type MapeamentoDoFeed = Partial<Record<CampoDoFeed, string>>;

const ALIASES: Record<CampoDoFeed, readonly string[]> = {
  id_externo: [
    "id_externo",
    "id externo",
    "external_id",
    "external id",
    "externalid",
    "id",
    "codigo",
    "código",
    "sku",
    "ref",
    "referencia",
    "referência",
    "codigo externo",
  ],
  nome: ["nome", "name", "titulo", "título", "title", "produto", "product", "nombre", "producto"],
  preco: ["preco", "preço", "price", "valor", "precio", "preco de venda", "preco_cents", "price in cents"],
  descricao: ["descricao", "descrição", "description", "descripcion", "descripción"],
  fotos: [
    "fotos",
    "foto",
    "imagem",
    "imagens",
    "image",
    "images",
    "photo",
    "photos",
    "url da foto",
    "photo url",
    "urls das fotos",
    "photo urls",
    "url_da_foto",
  ],
  quantidade: ["quantidade", "estoque", "stock", "qty", "quantity", "cantidad", "existencias"],
};


export interface ProdutoDoCatalogo {
  id: string;
  id_externo: string | null;
  nome: string;
  descricao: string | null;
  preco_cents: number;
  fotos: readonly string[] | null;
  quantidade: number;
  ativo: boolean;
}

export interface ProdutoParaCriar {
  id_externo: string;

  codigo: string;
  nome: string;
  descricao: string | null;
  preco_cents: number;

  fotos: string[] | null;
  quantidade: number | null;
}

export interface CamposDoProduto {
  nome?: string;
  descricao?: string;
  preco_cents?: number;

  fotos?: string[];
  quantidade?: number;
}

export interface ProdutoParaAtualizar {
  id: string;
  id_externo: string;
  campos: CamposDoProduto;

  mudou: string[];
}

export interface ProdutoParaDesativar {
  id: string;
  id_externo: string;
  nome: string;
}

export interface ErroDoItem {

  referencia: string;
  motivo: string;
}

export interface PlanoDaRodada {
  criar: ProdutoParaCriar[];
  atualizar: ProdutoParaAtualizar[];
  desativar: ProdutoParaDesativar[];
  inalterados: number;
  errosPorItem: ErroDoItem[];

  recusa: string | null;
}


export const MINIMO_PARA_O_TETO = 10;

export interface ResumoDoPlano {
  criar: number;
  atualizar: number;
  desativar: number;
  inalterados: number;
  erros: number;
}

export function resumoDoPlano(plan: PlanoDaRodada): ResumoDoPlano {
  return {
    criar: plan.criar.length,
    atualizar: plan.atualizar.length,
    desativar: plan.desativar.length,
    inalterados: plan.inalterados,
    erros: plan.errosPorItem.length,
  };
}

type Translator = (text: string) => string;
const withoutTranslation: Translator = (text) => text;


function normalizeKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function fieldOfKey(key: string, mapping: MapeamentoDoFeed): CampoDoFeed | null {
  const target = normalizeKey(key);
  for (const field of CAMPOS_DO_FEED) {
    const explicit = mapping[field];
    if (explicit !== undefined) {
      if (normalizeKey(explicit) === target) return field;
      continue;
    }
    if (ALIASES[field].some((alias) => normalizeKey(alias) === target)) return field;
  }
  return null;
}


function textNormalized(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return "";
  return String(value).replace(/\s+/g, " ").trim();
}


export function chaveDoIdExterno(id: string): string {
  return id.trim().toLowerCase();
}


const CODE_LIMIT = 60;

function signatureOfText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function codigoDoIdExterno(id: string): string {
  const base = id.replace(/\s+/g, " ").trim();
  if (base.length <= CODE_LIMIT) return base;
  const cutoff = base.slice(0, CODE_LIMIT - 9).trimEnd();
  return `${cutoff}-${signatureOfText(base)}`;
}


const PHOTO_SCHEMAS = new Set(["http:", "https:"]);


function photosOfItem(
  value: unknown,
  t: Translator,
): { ok: true; fotos: string[] | null } | { ok: false; motivo: string } {
  const raw = Array.isArray(value)
    ? value.map((v) => textNormalized(v))
    : textNormalized(value).split("|").map((v) => v.trim());
  const urls = raw.filter((u) => u !== "");
  if (urls.length === 0) return { ok: true, fotos: null };

  if (urls.length > MAXIMO_DE_FOTOS) {
    return {
      ok: false,
      motivo: t("the item has {quantidade} photos — the product accepts up to {limite}")
        .replace("{quantidade}", String(urls.length))
        .replaceAll("{limite}", String(MAXIMO_DE_FOTOS)),
    };
  }

  for (const url of urls) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (!parsed || !PHOTO_SCHEMAS.has(parsed.protocol) || parsed.hostname === "") {
      return {
        ok: false,
        motivo: t('photo not recognized ("{url}") — use the full address, starting with http:// or https://').replace(
          "{url}",
          () => url,
        ),
      };
    }
  }
  return { ok: true, fotos: urls };
}


function quantityOfItem(value: unknown): { ok: true; quantidade: number | null } | { ok: false } {
  const text = textNormalized(value);
  if (text === "") return { ok: true, quantidade: null };
  if (!/^(?:\d+|\d{1,3}([., \u00a0])\d{3}(?:\1\d{3})*)$/.test(text)) return { ok: false };
  const number = Number(text.replace(/[., \u00a0]/g, ""));
  if (!Number.isInteger(number) || number < 0 || number > 2_147_483_647) return { ok: false };
  return { ok: true, quantidade: number };
}

export type LeituraDoFeed =
  | { ok: true; registros: Record<string, unknown>[]; formato: FormatoDoFeed }
  | { ok: false; motivo: string };


const ENVELOPES = ["itens", "items", "produtos", "products", "data"];


export function lerFeed(content: string, format: FormatoDoFeed): LeituraDoFeed {
  const text = content.replace(/^\uFEFF/, "").trim();
  if (text === "") return { ok: false, motivo: "The feed is empty." };

  if (format === "json") {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, motivo: "The feed isn't valid JSON." };
    }
    if (Array.isArray(body)) return { ok: true, registros: body as Record<string, unknown>[], formato: format };
    if (body !== null && typeof body === "object") {
      const envelope = body as Record<string, unknown>;
      for (const key of ENVELOPES) {
        const list = envelope[key];
        if (Array.isArray(list)) {
          return { ok: true, registros: list as Record<string, unknown>[], formato: format };
        }
      }
    }
    return {
      ok: false,
      motivo: "The feed's JSON must be a list of items (or bring `itens`/`produtos` as a list).",
    };
  }

  const rows = parseCsv(text).filter((row) => row.some((cell) => cell.trim() !== ""));
  if (rows.length === 0) return { ok: false, motivo: "The feed is empty." };
  if (rows.length === 1) return { ok: false, motivo: "The feed's CSV only has the header." };

  const header = rows[0]!;
  const records: Record<string, unknown>[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]!;
    const record: Record<string, unknown> = {};
    header.forEach((title, column) => {
      const key = title.trim();
      if (key !== "") record[key] = row[column] ?? "";
    });
    records.push(record);
  }
  return { ok: true, registros: records, formato: format };
}

interface PlanOptions {
  existentes: readonly ProdutoDoCatalogo[];
  mapeamento?: MapeamentoDoFeed;
  t?: Translator;
}


export function planejarRodada(records: readonly unknown[], options: PlanOptions): PlanoDaRodada {
  const t = options.t ?? withoutTranslation;
  const mapping = options.mapeamento ?? {};

  const byKey = new Map<string, ProdutoDoCatalogo>();
  for (const product of options.existentes) {
    if (product.id_externo === null) continue;
    byKey.set(chaveDoIdExterno(product.id_externo), product);
  }

  const plan: PlanoDaRodada = { criar: [], atualizar: [], desativar: [], inalterados: 0, errosPorItem: [], recusa: null };

  const seenInFeed = new Set<string>();

  records.forEach((record, index) => {
    const position = `#${index + 1}`;
    if (record === null || typeof record !== "object" || Array.isArray(record)) {
      plan.errosPorItem.push({ referencia: position, motivo: t("the feed item isn't an object") });
      return;
    }

    const fields = new Map<CampoDoFeed, unknown>();
    for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
      const field = fieldOfKey(key, mapping);


      if (field && !fields.has(field)) fields.set(field, value);
    }

    const externalId = textNormalized(fields.get("id_externo"));
    if (externalId === "") {
      plan.errosPorItem.push({
        referencia: position,
        motivo: t("item without an external id — the feed needs an identifier column"),
      });
      return;
    }

    const key = chaveDoIdExterno(externalId);
    if (seenInFeed.has(key)) {
      plan.errosPorItem.push({
        referencia: externalId,
        motivo: t('external id repeated in the feed ("{id}") — only the first one counts').replace("{id}", () => externalId),
      });
      return;
    }
    seenInFeed.add(key);

    const name = textNormalized(fields.get("nome"));
    if (name === "") {
      plan.errosPorItem.push({ referencia: externalId, motivo: t("item without a product name") });
      return;
    }

    const rawPrice = textNormalized(fields.get("preco"));
    const price_cents = precoParaCentavos(rawPrice);
    if (price_cents === null) {
      plan.errosPorItem.push({
        referencia: externalId,
        motivo: t('price not recognized ("{valor}") — write it like this: 5.499,00').replace("{valor}", () => rawPrice),
      });
      return;
    }

    const photos = photosOfItem(fields.get("fotos"), t);
    if (!photos.ok) {
      plan.errosPorItem.push({ referencia: externalId, motivo: photos.motivo });
      return;
    }

    const quantity = quantityOfItem(fields.get("quantidade"));
    if (!quantity.ok) {
      plan.errosPorItem.push({
        referencia: externalId,
        motivo: t('invalid quantity ("{valor}") — use a whole number').replace(
          "{valor}",
          () => textNormalized(fields.get("quantidade")),
        ),
      });
      return;
    }

    const description = textNormalized(fields.get("descricao"));
    const current = byKey.get(key);

    if (!current) {
      plan.criar.push({
        id_externo: externalId,
        codigo: codigoDoIdExterno(externalId),
        nome: name,
        descricao: description === "" ? null : description,
        preco_cents: price_cents,
        fotos: photos.fotos,
        quantidade: quantity.quantidade,
      });
      return;
    }



    const fieldsNew: CamposDoProduto = {};
    const changed: string[] = [];

    if (current.nome !== name) {
      fieldsNew.nome = name;
      changed.push("nome");
    }
    if (description !== "" && (current.descricao ?? "") !== description) {
      fieldsNew.descricao = description;
      changed.push("descricao");
    }
    if (current.preco_cents !== price_cents) {
      fieldsNew.preco_cents = price_cents;
      changed.push("preco_cents");
    }
    if (photos.fotos !== null) {
      const currentLocal = current.fotos ?? [];
      const equal = currentLocal.length === photos.fotos.length && currentLocal.every((photo, i) => photo === photos.fotos![i]);
      if (!equal) {
        fieldsNew.fotos = photos.fotos;
        changed.push("fotos");
      }
    }
    if (quantity.quantidade !== null && current.quantidade !== quantity.quantidade) {
      fieldsNew.quantidade = quantity.quantidade;
      changed.push("quantidade");
    }


    const reactivate = current.ativo === false;
    if (reactivate) changed.push("ativo");

    if (changed.length === 0) {
      plan.inalterados += 1;
      return;
    }

    plan.atualizar.push({
      id: current.id,
      id_externo: externalId,
      campos: fieldsNew,
      mudou: changed,
    });

  });



  const active = [...byKey.values()].filter((product) => product.ativo);
  if (seenInFeed.size === 0) {
    if (active.length > 0) {
      plan.recusa = t("the feed didn't bring any recognizable item — no product was deactivated");
    }
    return plan;
  }
  for (const product of active) {
    if (seenInFeed.has(chaveDoIdExterno(product.id_externo!))) continue;
    plan.desativar.push({ id: product.id, id_externo: product.id_externo!, nome: product.nome });
  }
  if (active.length >= MINIMO_PARA_O_TETO && plan.desativar.length * 2 > active.length) {
    plan.recusa = t(
      "the feed would deactivate {quantidade} of {total} active products, more than half — nothing was applied. Check the feed; to discontinue those products, deactivate them on the Products screen",
    )
      .replace("{quantidade}", String(plan.desativar.length))
      .replace("{total}", String(active.length));
    plan.desativar = [];
  }

  return plan;
}

export type ResultadoDoPlanejamento = { ok: true; plano: PlanoDaRodada } | { ok: false; motivo: string };


export function planejarFeed(
  entry: { conteudo: string; formato: FormatoDoFeed } & PlanOptions,
): ResultadoDoPlanejamento {
  const reading = lerFeed(entry.conteudo, entry.formato);
  if (!reading.ok) return { ok: false, motivo: reading.motivo };
  return {
    ok: true,
    plano: planejarRodada(reading.registros, {
      existentes: entry.existentes,
      mapeamento: entry.mapeamento,
      t: entry.t,
    }),
  };
}
