import type { SheetMatrix } from "@/lib/planilha/ler-arquivo";
import type {
  CandidatoNaPlanilha,
  LinhaExcluida,
  MotivoDeExclusao,
} from "@/lib/prospecting/importacao-previa";
import { TEXTO_DO_MOTIVO } from "@/lib/prospecting/importacao-previa";
import { normalizeProspectPhone, safePublicLink } from "@/lib/prospecting/schema";


export const PLANILHA_MAX_LINHAS = 500;

type Field = "name" | "phone" | "website" | "category" | "address" | "emails" | "socials";

const COLUMNS: Record<Field, readonly string[]> = {
  name: ["empresa", "nome", "nome fantasia", "razao social", "negocio", "nombre", "business", "company", "name"],
  phone: ["telefone", "celular", "whatsapp", "fone", "phone", "telefono", "movil"],
  website: ["site", "website", "url", "pagina", "sitio web"],
  category: ["segmento", "categoria", "ramo", "nicho", "rubro", "segment", "category"],
  address: ["endereco", "cidade", "local", "direccion", "address", "city"],
  emails: ["email", "e-mail", "correo"],
  socials: ["instagram", "facebook", "linkedin", "redes"],
};

const MULTIPLAS: ReadonlySet<Field> = new Set<Field>(["address", "emails", "socials"]);

function normalizeHeader(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function fieldOfColumn(header: string): Field | null {
  const target = normalizeHeader(header);
  for (const [field, shapes] of Object.entries(COLUMNS) as [Field, readonly string[]][]) {
    if (shapes.includes(target)) return field;
  }
  return null;
}

function siteOfCell(raw: string): string | null {
  if (!raw) return null;
  const withProtocol = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  const url = safePublicLink(withProtocol);
  return url && url.length <= 500 ? url : null;
}

export type LeituraDaPlanilhaDeProspeccao =
  | {
      candidatos: CandidatoNaPlanilha[];
      erros: LinhaExcluida[];
      colunasIgnoradas: string[];
    }
  | { erro: string };

export function lerPlanilhaDeProspeccao(sheet: SheetMatrix): LeituraDaPlanilhaDeProspeccao {
  if (sheet.rows.length > PLANILHA_MAX_LINHAS) {
    return { erro: `At most ${PLANILHA_MAX_LINHAS} data rows.` };
  }

  const columns = new Map<Field, number[]>();
  const columnsIgnored: string[] = [];
  sheet.headers.forEach((title, i) => {
    const fieldLocal = fieldOfColumn(title);
    if (fieldLocal && (MULTIPLAS.has(fieldLocal) || !columns.has(fieldLocal))) {
      columns.set(fieldLocal, [...(columns.get(fieldLocal) ?? []), i]);
    } else if (title.trim() !== "") {
      columnsIgnored.push(title.trim());
    }
  });

  if (!columns.has("name") || !columns.has("phone")) {
    const found = sheet.headers.map((h) => h.trim()).filter(Boolean);
    return {
      erro:
        `The spreadsheet needs one column with the company name and another with the phone. I found: ${found.join(", ") || "no column"}. Accepted names for the company: ${COLUMNS.name.join(", ")}. Accepted names for the phone: ${COLUMNS.phone.join(", ")}.`,
    };
  }

  const values = (row: string[], fieldLocal2: Field): string[] =>
    (columns.get(fieldLocal2) ?? []).map((i) => (row[i] ?? "").trim()).filter(Boolean);
  const first = (rowLocal: string[], fieldLocal3: Field) => values(rowLocal, fieldLocal3)[0] ?? "";

  const candidates: CandidatoNaPlanilha[] = [];
  const errors: LinhaExcluida[] = [];
  const phonesSeenItems = new Map<string, number>();

  sheet.rows.forEach((rawLocal, i) => {
    const rowLocal2 = sheet.rowNumbers?.[i] ?? i + 2;
    if (rawLocal.every((c) => c.trim() === "")) return;

    const name = first(rawLocal, "name").replace(/\s+/g, " ").slice(0, 200);
    if (name.length < 2) {
      errors.push({ linha: rowLocal2, telefone: null, codigo: "sem_nome", motivo: TEXTO_DO_MOTIVO.sem_nome });
      return;
    }

    const rawPhone = first(rawLocal, "phone");
    const phone = normalizeProspectPhone(rawPhone);
    if (!phone) {
      const code: MotivoDeExclusao = rawPhone ? "telefone_invalido" : "sem_telefone";
      errors.push({ linha: rowLocal2, telefone: null, codigo: code, motivo: TEXTO_DO_MOTIVO[code] });
      return;
    }
    const alreadySeen = phonesSeenItems.get(phone);
    if (alreadySeen !== undefined) {
      errors.push({
        linha: rowLocal2,
        telefone: phone,
        codigo: "repetido_na_planilha",
        motivo: TEXTO_DO_MOTIVO.repetido_na_planilha,
        detalhe: `linha ${alreadySeen}`,
      });
      return;
    }
    phonesSeenItems.set(phone, rowLocal2);

    const emails = [
      ...new Set(
        values(rawLocal, "emails")
          .flatMap((v) => v.split(/[,;\s]+/))
          .filter((e) => e.includes("@"))
          .map((e) => e.slice(0, 500)),
      ),
    ].slice(0, 5);
    const socials = [
      ...new Set(
        values(rawLocal, "socials")
          .flatMap((v) => v.split(/[,;\s]+/))
          .map((v) => safePublicLink(v))
          .filter((v): v is string => !!v && v.length < 500),
      ),
    ].slice(0, 15);

    candidates.push({
      linha: rowLocal2,
      prospect: {
        key: `planilha:${phone}`,
        name,
        phone,
        website: siteOfCell(first(rawLocal, "website")),
        category: first(rawLocal, "category").slice(0, 500) || null,
        address: values(rawLocal, "address").join(", ").slice(0, 500) || null,
        maps_url: null,
        rating: null,
        reviews: null,
        emails,
        socials,
      },
    });
  });

  return { candidatos: candidates, erros: errors, colunasIgnoradas: columnsIgnored };
}
