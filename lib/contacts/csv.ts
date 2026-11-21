import { perfilDoPais, type DocumentoDoTitular } from "@/lib/legal/perfil-do-pais";
import { normalizePhoneBR } from "@/lib/webhooks/inbound";
import { normalizarTags } from "@/lib/contacts/tag-normalizada";
/** Parser de CSV para importação de contatos — RFC 4180, zero dependências. */

/** Máximo defensivo: arquivo maior que isso é recusado antes do parse. */
/** Os BYTES do upload viram texto — e o arquivo que não é texto é RECUSADO. */
/**
 * A partir de quantos bytes por substituição o arquivo deixa de ser "latin-1" e
 * passa a ser "UTF-8 com um byte ruim".
 */
const MAX_BYTES_POR_SUBSTITUICAO = 100;

/** Ou o texto saiu legível, ou o arquivo não é texto. Não existe terceiro estado. */
export type BytesDecodificados = { texto: string } | { binario: true };

/**
 * A decisão de codificação deste repo, sobre os BYTES — uma só, para todo
 * arquivo que chega de fora.
 */
export function decodificarBytesDeTexto(bytes: ArrayBuffer | Uint8Array): BytesDecodificados {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  const utf8 = new TextDecoder("utf-8").decode(buf);
  const substituicoes = (utf8.match(/\uFFFD/g) ?? []).length;
  // Sem nenhuma: UTF-8 válido, e a prova é completa.
  if (substituicoes === 0) return { texto: semBom(utf8) };
  // Com poucas: é UTF-8 com sujeira pontual, não outro charset. Trocar de
  // decoder aqui estragaria o arquivo inteiro para consertar um caractere.
  if (buf.byteLength / substituicoes > MAX_BYTES_POR_SUBSTITUICAO) {
    return { texto: semBom(utf8) };
  }

  const latin = new TextDecoder("windows-1252").decode(buf);
  // eslint-disable-next-line no-control-regex -- é exatamente o que se procura
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(latin)) return { binario: true };
  return { texto: semBom(latin) };
}

/** O mesmo, com a frase da tela de importação de planilha. */
export function decodificarCsv(bytes: ArrayBuffer | Uint8Array): { texto: string } | { erro: string } {
  const decodificado = decodificarBytesDeTexto(bytes);
  if ("binario" in decodificado) {
    return {
      erro:
        "This file doesn't look like a text CSV. In Excel, use “Save As” → “CSV UTF-8 (Comma delimited)”.",
    };
  }
  return decodificado;
}

/** O BOM vira caractere invisível no primeiro cabeçalho e cria coluna fantasma. */
function semBom(texto: string): string {
  return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
}

export const CSV_MAX_BYTES = 5 * 1024 * 1024;

/** Teto de linhas de dados por importação (protege o round-trip do handler). */
export const CSV_MAX_DATA_ROWS = 500;

const DELIMITERS = [",", ";", "\t"] as const;

/**
 * Parseia CSV RFC 4180: campos entre aspas com vírgula/quebra dentro, aspas
 * escapadas como "", separadores CRLF, CR ou LF.
 */
export function parseCsv(raw: string): string[][] {
  return parseCsvComLinhas(raw).map((linha) => linha.cells);
}

/** Numera os registros antes de descartar os vazios. Uma quebra entre aspas pertence à célula. */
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
  // Última linha sem quebra final ainda precisa entrar.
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
    // Conta apenas fora de aspas — vírgula dentro de "Silva, Maria" não é delimitador.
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

// Cabeçalho → campo canônico

/**
 * Aceita apelidos pt-BR/en/es porque a planilha é feita por humano: quem importa
 * tem "Telefone" (ou "Teléfono") no Excel, não "phone_number".
 */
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

function normalizaHeader(h: string): string {
  return h
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/** Mapeia a linha de cabeçalho para os índices dos campos canônicos. */
export function mapHeader(
  header: string[],
  t?: (text: string) => string,
  documento?: DocumentoDoTitular,
): { indices: Record<string, number>; motivo: string | null } {
  const _t = t || ((x) => x);
  const doc = documento ?? perfilDoPais(null).documento;
  const aliases: Record<string, readonly string[]> = {
    ...HEADER_ALIASES,
    cpf: [...(HEADER_ALIASES.cpf ?? []), ...doc.apelidosDoCabecalho],
  };
  const indices: Record<string, number> = {};
  header.forEach((rawCell, idx) => {
    const cell = normalizaHeader(rawCell);
    for (const [campo, lista] of Object.entries(aliases)) {
      if (lista.includes(cell) && indices[campo] === undefined) {
        indices[campo] = idx;
        break;
      }
    }
  });
  const temIdentificador = indices.phone_number !== undefined || indices.email !== undefined;
  return {
    indices,
    motivo: temIdentificador ? null : _t("header has no phone or email column"),
  };
}

// Normalização de valor por campo

export interface LinhaNormalizada {
  name?: string;
  display_name?: string;
  email?: string;
  phone_number?: string;
  cpf?: string;
  birthdate?: string;
  tags?: string[];
}

/** Telephone → E.164 **assumindo Brasil quando não há DDI**. */
export function normalizaTelefone(raw: string): string | null {
  return normalizePhoneBR(raw);
}

/** Data → ISO `YYYY-MM-DD`. Aceita ISO nativo e BR `DD/MM/YYYY` (o do Excel). */
function ehDataReal(ano: number, mes: number, dia: number): boolean {
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

export function normalizaData(raw: string): string | null {
  const t = raw.trim();
  if (t === "") return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return ehDataReal(+iso[1]!, +iso[2]!, +iso[3]!) ? t : null;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if (br) {
    return ehDataReal(+br[3]!, +br[2]!, +br[1]!) ? `${br[3]}-${br[2]}-${br[1]}` : null;
  }
  return null;
}

/**
 * Converte UMA linha de dados (já mapeada pelo mapHeader) nos campos de contato.
 * Campos ausentes ficam undefined;
 */
export function mapLinha(
  cells: string[],
  indices: Record<string, number>,
  t?: (text: string) => string,
  documento?: DocumentoDoTitular,
  /** O exemplo de telefone do PAÍS da organização; sem ele, a mensagem de erro
   *  ensinava o DDI brasileiro a quem importa uma planilha de Lisboa. */
  telefoneExemplo?: string,
): { contato: LinhaNormalizada; motivo: string | null } {
  const _t = t || ((x) => x);
  const doc = documento ?? perfilDoPais(null).documento;
  const exemploDeTelefone = telefoneExemplo ?? perfilDoPais(null).telefoneExemplo;
  const get = (campo: string): string => {
    const idx = indices[campo];
    return idx === undefined ? "" : (cells[idx] ?? "").trim();
  };

  const contato: LinhaNormalizada = {};

  const name = get("name");
  if (name !== "") contato.name = name.slice(0, 200);
  const displayName = get("display_name");
  if (displayName !== "") contato.display_name = displayName.slice(0, 200);

  const email = get("email");
  if (email !== "") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { contato: {}, motivo: _t("invalid email: ") + `"${email}"` };
    }
    contato.email = email;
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
          `${exemploDeTelefone})`,
      };
    }
    contato.phone_number = phone;
  }

  if (contato.phone_number === undefined && contato.email === undefined) {
    return { contato: {}, motivo: _t("row with no phone or email") };
  }

  // O documento é normalizado pelo PERFIL do país, e não por `replace(/\D/g,"")`:
  const cpf = doc.normaliza(get("cpf"));
  if (cpf !== "") contato.cpf = cpf;

  const birthdateRaw = get("birthdate");
  if (birthdateRaw !== "") {
    const birthdate = normalizaData(birthdateRaw);
    if (birthdate === null) {
      return {
        contato: {},
        motivo: `invalid date of birth: "${birthdateRaw}" (use YYYY-MM-DD or DD/MM/YYYY)`,
      };
    }
    contato.birthdate = birthdate;
  }

  const tagsRaw = get("tags");
  if (tagsRaw !== "") {
    // Caixa baixa e sem repetição pela MESMA regra da ficha e da API, para o
    // filtro casar; o teto de 20 marcadores segue aqui (issue #1224).
    const tags = normalizarTags(tagsRaw.split(/[;|]/)).slice(0, 20);
    if (tags.length > 0) contato.tags = tags;
  }

  return { contato, motivo: null };
}
