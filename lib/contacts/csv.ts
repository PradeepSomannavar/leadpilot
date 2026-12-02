import { perfilDoPais, type DocumentoDoTitular } from "@/lib/legal/perfil-do-pais";
import { normalizePhoneBR } from "@/lib/webhooks/inbound";
import { normalizarTags } from "@/lib/contacts/tag-normalizada";

const MAX_BYTES_BY_REPLACEMENT = 100;

export type BytesDecodificados = { texto: string } | { binario: true };

export function decodificarBytesDeTexto(bytes: ArrayBuffer | Uint8Array): BytesDecodificados {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  const utf8 = new TextDecoder("utf-8").decode(buf);
  const replacements = (utf8.match(/\uFFFD/g) ?? []).length;
  if (replacements === 0) return { texto: withoutGood(utf8) };
  if (buf.byteLength / replacements > MAX_BYTES_BY_REPLACEMENT) {
    return { texto: withoutGood(utf8) };
  }

  const latin = new TextDecoder("windows-1252").decode(buf);
  // eslint-disable-next-line no-control-regex -- é exatamente o que se procura
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(latin)) return { binario: true };
  return { texto: withoutGood(latin) };
}

export function decodificarCsv(bytes: ArrayBuffer | Uint8Array): { texto: string } | { erro: string } {
  const decoded = decodificarBytesDeTexto(bytes);
  if ("binario" in decoded) {
    return {
      erro:
        "This file doesn't look like a text CSV. In Excel, use “Save As” → “CSV UTF-8 (Comma delimited)”.",
    };
  }
  return decoded;
}

function withoutGood(textLocal: string): string {
  return textLocal.charCodeAt(0) === 0xfeff ? textLocal.slice(1) : textLocal;
}

export const CSV_MAX_BYTES = 5 * 1024 * 1024;

export const CSV_MAX_DATA_ROWS = 500;

const DELIMITERS = [",", ";", "\t"] as const;

export function parseCsv(raw: string): string[][] {
  return parseCsvComLinhas(raw).map((rowLocal) => rowLocal.cells);
}

export function parseCsvComLinhas(raw: string): { cells: string[]; rowNumber: number }[] {
  const text = raw.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);

  const rows: { cells: string[]; rowNumber: number }[] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let rowNumber = 1;
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push({ cells: row, rowNumber });
      rowNumber += 1;
      row = [];
      field = "";
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push({ cells: row, rowNumber });
  }
  return rows.filter(({ cells }) => !(cells.length === 1 && cells[0] === ""));
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\r|\n/, 1)[0] ?? "";
  let best: string = DELIMITERS[0];
  let bestCount = -1;
  for (const d of DELIMITERS) {
    let count = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === d && !inQuotes) count += 1;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}


const HEADER_ALIASES: Record<string, readonly string[]> = {
  name: ["name", "nome", "cliente", "nombre"],
  display_name: ["display_name", "apelido", "nome_de_exibicao", "apodo", "nombre_para_mostrar"],
  email: ["email", "e_mail", "correo", "correo_electronico"],
  phone_number: ["phone_number", "telefone", "whatsapp", "celular", "fone", "telefono", "movil"],
  cpf: ["cpf"],
  birthdate: [
    "birthdate",
    "nascimento",
    "data_de_nascimento",
    "aniversario",
    "nacimiento",
    "fecha_de_nacimiento",
    "cumpleanos",
  ],
  tags: ["tags", "etiquetas", "grupos"],
};

function normalizeHeader(h: string): string {
  return h
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function mapHeader(
  header: string[],
  t?: (text: string) => string,
  document?: DocumentoDoTitular,
): { indices: Record<string, number>; motivo: string | null } {
  const _t = t || ((x) => x);
  const doc = document ?? perfilDoPais(null).documento;
  const aliases: Record<string, readonly string[]> = {
    ...HEADER_ALIASES,
    cpf: [...(HEADER_ALIASES.cpf ?? []), ...doc.apelidosDoCabecalho],
  };
  const indices: Record<string, number> = {};
  header.forEach((rawCell, idx) => {
    const cell = normalizeHeader(rawCell);
    for (const [fieldLocal, list] of Object.entries(aliases)) {
      if (list.includes(cell) && indices[fieldLocal] === undefined) {
        indices[fieldLocal] = idx;
        break;
      }
    }
  });
  const hasIdentifier = indices.phone_number !== undefined || indices.email !== undefined;
  return {
    indices,
    motivo: hasIdentifier ? null : _t("header has no phone or email column"),
  };
}


export interface LinhaNormalizada {
  name?: string;
  display_name?: string;
  email?: string;
  phone_number?: string;
  cpf?: string;
  birthdate?: string;
  tags?: string[];
}

export function normalizaTelefone(raw: string): string | null {
  return normalizePhoneBR(raw);
}

function isDataReal(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function normalizaData(raw: string): string | null {
  const t = raw.trim();
  if (t === "") return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return isDataReal(+iso[1]!, +iso[2]!, +iso[3]!) ? t : null;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if (br) {
    return isDataReal(+br[3]!, +br[2]!, +br[1]!) ? `${br[3]}-${br[2]}-${br[1]}` : null;
  }
  return null;
}

export function mapLinha(
  cells: string[],
  indices: Record<string, number>,
  t?: (text: string) => string,
  documentLocal?: DocumentoDoTitular,
  phoneExample?: string,
): { contato: LinhaNormalizada; motivo: string | null } {
  const _t = t || ((x) => x);
  const doc = documentLocal ?? perfilDoPais(null).documento;
  const exampleOfPhone = phoneExample ?? perfilDoPais(null).telefoneExemplo;
  const get = (fieldLocal2: string): string => {
    const idx = indices[fieldLocal2];
    return idx === undefined ? "" : (cells[idx] ?? "").trim();
  };

  const contact: LinhaNormalizada = {};

  const name = get("name");
  if (name !== "") contact.name = name.slice(0, 200);
  const displayName = get("display_name");
  if (displayName !== "") contact.display_name = displayName.slice(0, 200);

  const email = get("email");
  if (email !== "") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { contato: {}, motivo: _t("invalid email: ") + `"${email}"` };
    }
    contact.email = email;
  }

  const phoneRaw = get("phone_number");
  if (phoneRaw !== "") {
    const phone = normalizaTelefone(phoneRaw);
    if (phone === null) {
      return {
        contato: {},
        motivo:
          _t("invalid phone number: ") +
          `"${phoneRaw}"` +
          _t(" (use the number with the country code, for example ") +
          `${exampleOfPhone})`,
      };
    }
    contact.phone_number = phone;
  }

  if (contact.phone_number === undefined && contact.email === undefined) {
    return { contato: {}, motivo: _t("row with no phone or email") };
  }

  const cpf = doc.normaliza(get("cpf"));
  if (cpf !== "") contact.cpf = cpf;

  const birthdateRaw = get("birthdate");
  if (birthdateRaw !== "") {
    const birthdate = normalizaData(birthdateRaw);
    if (birthdate === null) {
      return {
        contato: {},
        motivo: `invalid date of birth: "${birthdateRaw}" (use YYYY-MM-DD or DD/MM/YYYY)`,
      };
    }
    contact.birthdate = birthdate;
  }

  const tagsRaw = get("tags");
  if (tagsRaw !== "") {
    const tags = normalizarTags(tagsRaw.split(/[;|]/)).slice(0, 20);
    if (tags.length > 0) contact.tags = tags;
  }

  return { contato: contact, motivo: null };
}
