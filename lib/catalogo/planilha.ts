import { MAXIMO_DE_FOTOS } from "@/lib/catalogo/fotos";
import { parseCsv } from "@/lib/contacts/csv";
import { precoParaCentavos } from "@/lib/schemas/produtos";




const COLUMNS: Record<string, readonly string[]> = {
  codigo: ["codigo", "código", "code", "sku", "ref", "referencia", "referência", "reference", "cod"],
  nome: ["nome", "produto", "descricao", "descrição", "description", "titulo", "título", "title", "item", "nombre", "producto", "descripcion", "descripción", "articulo", "artículo"],
  preco: ["preco", "preço", "price", "valor", "preco de venda", "preço de venda", "sale price", "venda", "precio", "precio de venta", "venta"],
  custo: ["custo", "preco de custo", "preço de custo", "cost price", "purchase", "compra", "costo", "coste", "precio de costo", "precio de coste"],
  marca: ["marca", "brand", "branding", "fabricante"],
  categoria: ["categoria", "tipo", "departamento"],
  capacidade: ["capacidade", "armazenamento", "capacidad", "almacenamiento"],
  quantidade: ["quantidade", "estoque", "qtd", "qtde", "qty", "cantidad", "existencias", "stock"],

  fotos: [
    "foto",
    "fotos",
    "imagem",
    "imagens",
    "url da foto",
    "photo url",
    "url da imagem",
    "image url",
    "urls das fotos",
    "photo urls",
    "foto url",
    "imagen",
    "imagenes",
  ],
};

function normalizeHeader(textLocal: string): string {
  return textLocal
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}


const DESCRIBE = new Set(["descricao", "descrição", "descripcion", "descripción"].map(normalizeHeader));


function fieldOfColumn(header: string): string | null {
  const target = normalizeHeader(header);
  for (const [field, shapes] of Object.entries(COLUMNS)) {
    if (shapes.some((f) => normalizeHeader(f) === target)) return field;
  }
  return null;
}


const CODE_LIMIT = 60;


const CAPACITY_LIMIT = 60;


const SIGNATURE_SIZE = 8;


function normalizeIdentity(textLocal: string): string {
  return textLocal.replace(/\s+/g, " ").trim();
}

function codeOfProduct(textLocal: string): string {
  const base = normalizeIdentity(textLocal);
  if (base.length <= CODE_LIMIT) return base;

  const cutoff = base.slice(0, CODE_LIMIT - 1 - SIGNATURE_SIZE).trimEnd();
  return `${cutoff}-${signatureOfText(base)}`;
}


function signatureOfText(textLocal: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < textLocal.length; i += 1) {
    h ^= textLocal.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(SIGNATURE_SIZE, "0");
}


export function chaveDoCodigo(code: string): string {
  return code.toLowerCase();
}


function quantityOfSpreadsheet(textLocal: string): number | null {
  if (textLocal === "") return 0;


  if (!/^(?:\d+|\d{1,3}([., \u00a0])\d{3}(?:\1\d{3})*)$/.test(textLocal)) return null;
  const quantity = Number(textLocal.replace(/[., \u00a0]/g, ""));
  return Number.isInteger(quantity) && quantity <= 2_147_483_647 ? quantity : null;
}


const PHOTO_SCHEMAS = new Set(["http:", "https:"]);


function photosOfRow(
  textLocal: string,
  t: (textLocal: string) => string,
): { fotos: string[] | null } | { motivo: string } {
  if (textLocal === "") return { fotos: null };

  const invalid = (url: string): { motivo: string } => ({
    motivo: t(
      'photo not recognized ("{url}") — use the full address, starting with http:// or https://',
    ).replace("{url}", () => url),
  });

  const urls = textLocal
    .split("|")
    .map((u) => u.trim())
    .filter((u) => u !== "");

  if (urls.length > MAXIMO_DE_FOTOS) {
    return {
      motivo: t(
        "the row has {quantidade} photos — the product accepts up to {limite}. Keep the first {limite} in the column.",
      )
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
      return invalid(url);
    }
  }
  return { fotos: urls };
}

export interface LinhaImportada {

  linha: number;
  codigo: string;
  nome: string;
  preco_cents: number;
  custo_cents: number | null;
  marca?: string;
  categoria?: string;

  capacidade?: string | null;
  quantidade: number;
  controla_estoque: boolean;

  descricao?: string;

  fotos?: string[];
}

export interface ErroDaLinha {

  linha: number;
  motivo: string;
}

export interface ResultadoDaLeitura {
  produtos: LinhaImportada[];
  erros: ErroDaLinha[];

  colunasIgnoradas: string[];
}

export function lerPlanilha(
  content: string,
  t?: (text: string) => string,
  options: { capacidade?: boolean } = {},
): ResultadoDaLeitura | { erro: string } {
  const _t = t || ((x) => x);
  const rows = parseCsv(content).filter((l) => l.some((c) => c.trim() !== ""));
  if (rows.length === 0) return { erro: _t("The spreadsheet is empty.") };

  const header = rows[0]!;
  const map = new Map<number, string>();
  const columnsIgnored: string[] = [];
  header.forEach((title, i) => {
    const column = fieldOfColumn(title);

    const field = column === "capacidade" && !options.capacidade ? null : column;
    if (field) map.set(i, field);
    else if (title.trim() !== "") columnsIgnored.push(title.trim());
  });



  const indexesOfName = [...map.entries()].filter(([, field]) => field === "nome").map(([i]) => i);
  if (indexesOfName.length > 1) {
    const describe = (i: number) => DESCRIBE.has(normalizeHeader(header[i] ?? ""));
    if (indexesOfName.some((i) => !describe(i))) {
      for (const i of indexesOfName) if (describe(i)) map.set(i, "descricao");
    }
  }

  const fields = new Set(map.values());


  const missing = ["nome", "preco"].filter((c) => !fields.has(c));
  if (missing.length > 0) {

    const request =
      missing.length === 2
        ? _t("The spreadsheet needs a name column and a price column. Found: ")
        : missing[0] === "nome"
          ? _t("The spreadsheet needs a name column. Found: ")
          : _t("The spreadsheet needs a price column. Found: ");
    return {
      erro:
        request + (header.filter((c) => c.trim()).join(", ") || _t("no column")) + ".",
    };
  }

  const products: LinhaImportada[] = [];
  const errors: ErroDaLinha[] = [];

  const codesSeen = new Map<string, { linha: number; codigo: string }>();

  for (let i = 1; i < rows.length; i += 1) {
    const raw = rows[i]!;
    const numberInSpreadsheet = i + 1;
    const value = (field: string): string => {
      for (const [idx, c] of map) if (c === field) return (raw[idx] ?? "").trim();
      return "";
    };

    const name = value("nome").replace(/\s+/g, " ");
    if (name === "") {
      errors.push({ linha: numberInSpreadsheet, motivo: _t("no product name") });
      continue;
    }

    const price_cents = precoParaCentavos(value("preco"));
    if (price_cents === null) {

      errors.push({
        linha: numberInSpreadsheet,
        motivo:
          _t("price not recognized (") + `"${value("preco")}"` + ")" + _t(" — write it like this: 5,499.00"),
      });
      continue;
    }

    const costText = value("custo");
    const cost_cents = costText === "" ? null : precoParaCentavos(costText);
    if (costText !== "" && cost_cents === null) {
      errors.push({
        linha: numberInSpreadsheet,
        motivo: _t("cost not recognized (") + `"${costText}"` + ")",
      });
      continue;
    }


    const hasStockColumn = fields.has("quantidade");
    const quantityText = value("quantidade");
    const quantity = quantityOfSpreadsheet(quantityText);
    if (quantity === null) {
      errors.push({
        linha: numberInSpreadsheet,
        motivo: _t('invalid quantity ("{valor}") — use a whole number from 0 to 2147483647')
          .replace("{valor}", () => quantityText),
      });
      continue;
    }



    const capacity = value("capacidade");
    if (capacity.length > CAPACITY_LIMIT) {
      errors.push({ linha: numberInSpreadsheet, motivo: _t("capacity longer than 60 characters") });
      continue;
    }



    const photos = photosOfRow(value("fotos"), _t);
    if ("motivo" in photos) {
      errors.push({ linha: numberInSpreadsheet, motivo: photos.motivo });
      continue;
    }



    const description = value("descricao").slice(0, 2000).trim();
    const code = codeOfProduct(value("codigo") || name);
    const previous = codesSeen.get(chaveDoCodigo(code));
    if (previous) {


      const sentence =
        previous.codigo === code
          ? _t('duplicate code in the spreadsheet ("{codigo}") — already on row {linha}')
          : _t(
              'duplicate code in the spreadsheet ("{codigo}") — already on row {linha}, written "{anterior}". Upper and lower case don\'t change the code.',
            );
      const values: Record<string, string> = {
        codigo: code,
        linha: String(previous.linha),
        anterior: previous.codigo,
      };


      errors.push({
        linha: numberInSpreadsheet,
        motivo: sentence.replace(/\{(codigo|linha|anterior)\}/g, (_, name: string) => values[name]!),
      });
      continue;
    }
    codesSeen.set(chaveDoCodigo(code), { linha: numberInSpreadsheet, codigo: code });

    products.push({
      linha: numberInSpreadsheet,
      codigo: code,
      nome: name,
      preco_cents: price_cents,
      custo_cents: cost_cents,
      ...(value("marca") ? { marca: value("marca") } : {}),
      ...(value("categoria") ? { categoria: value("categoria") } : {}),
      ...(fields.has("capacidade") ? { capacidade: capacity || null } : {}),
      quantidade: quantity,
      controla_estoque: hasStockColumn,
      ...(description ? { descricao: description } : {}),
      ...(photos.fotos ? { fotos: photos.fotos } : {}),
    });
  }

  return { produtos: products, erros: errors, colunasIgnoradas: columnsIgnored };
}
