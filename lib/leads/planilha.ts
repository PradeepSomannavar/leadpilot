import { normalizePhoneNumber, parseCsv } from "@/lib/contacts/csv";
import { precoParaCentavos } from "@/lib/schemas/produtos";




const COLUMNS: Record<string, readonly string[]> = {
  titulo: [
    "nome", "titulo", "título", "lead", "negocio", "negócio", "oportunidade", "empresa", "assunto",
    "nombre", "oportunidad", "asunto",
  ],
  contato: [
    "contact name", "nome do contato", "contato", "responsavel", "responsável", "pessoa",
    "nombre del contacto", "contacto", "responsable", "persona",
  ],
  telefone: ["telefone", "celular", "whatsapp", "fone", "phone", "telefono", "movil"],
  email: ["email", "e-mail", "correo", "correo electronico"],
  descricao: [
    "descricao", "descrição", "observacao", "observação", "observacoes", "observações", "notas", "detalhes",
    "descripcion", "observacion", "observaciones", "detalles",
  ],
  valor: ["valor", "preco", "preço", "ticket", "value", "precio", "importe", "monto"],
  origem: ["origem", "fonte", "canal", "source", "origen", "fuente"],
  etiquetas: ["tags", "etiquetas", "marcadores"],
};

function normalizeHeader(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function fieldOfColumn(header: string): string | null {
  const target = normalizeHeader(header);
  for (const [field, shapes] of Object.entries(COLUMNS)) {
    if (shapes.some((f) => normalizeHeader(f) === target)) return field;
  }
  return null;
}

export interface LinhaDeLead {

  linha: number;
  title: string;
  description: string | null;
  value_cents: number | null;

  telefone: string | null;
  nome_do_contato: string | null;
  email: string | null;
  tags: string[];
  source: string;
}

export interface ErroDaLinha {
  linha: number;
  motivo: string;
}

export interface ResultadoDaLeitura {
  leads: LinhaDeLead[];
  erros: ErroDaLinha[];

  colunasIgnoradas: string[];
}


export const ORIGEM_DA_PLANILHA = "importacao_planilha";

export function lerPlanilhaDeLeads(
  content: string,
  t?: (text: string) => string,
): ResultadoDaLeitura | { erro: string } {
  const _t = t || ((x) => x);
  const rows = parseCsv(content).filter((l) => l.some((c) => c.trim() !== ""));
  if (rows.length === 0) return { erro: _t("The spreadsheet is empty.") };

  const header = rows[0]!;
  const map = new Map<number, string>();
  const columnsIgnored: string[] = [];
  header.forEach((title, i) => {
    const field = fieldOfColumn(title);
    if (field && ![...map.values()].includes(field)) map.set(i, field);
    else if (title.trim() !== "") columnsIgnored.push(title.trim());
  });

  const fields = new Set(map.values());


  if (!fields.has("titulo") && !fields.has("contato")) {
    return {
      erro:
        _t("The spreadsheet needs a column with the deal's or contact's name. Found: ") +
        (header.filter((c) => c.trim()).join(", ") || _t("no column")) +
        ".",
    };
  }

  const leads: LinhaDeLead[] = [];
  const errors: ErroDaLinha[] = [];

  for (let i = 1; i < rows.length; i += 1) {
    const raw = rows[i]!;
    const numberInSpreadsheet = i + 1;
    const value = (field: string): string => {
      for (const [idx, c] of map) if (c === field) return (raw[idx] ?? "").trim();
      return "";
    };

    const nameOfContact = value("contato").replace(/\s+/g, " ");


    const title = (value("titulo").replace(/\s+/g, " ") || nameOfContact).slice(0, 200);
    if (title.length < 2) {
      errors.push({ linha: numberInSpreadsheet, motivo: _t("no deal name and no contact name") });
      continue;
    }

    const valueText = value("valor");
    const value_cents = valueText === "" ? null : precoParaCentavos(valueText);
    if (valueText !== "" && value_cents === null) {

      errors.push({
        linha: numberInSpreadsheet,
        motivo:
          _t("unrecognized value (") + `"${valueText}"` + ")" + _t(" — write it like this: 1,200.00"),
      });
      continue;
    }

    const phoneText = value("telefone");
    const phone = phoneText === "" ? null : normalizePhoneNumber(phoneText);
    if (phoneText !== "" && phone === null) {


      errors.push({
        linha: numberInSpreadsheet,
        motivo:
          _t("unrecognized phone number (") +
          `"${phoneText}"` +
          ")" +
          _t(" — the deal was created without a contact"),
      });
    }

    const emailText = value("email");

    leads.push({
      linha: numberInSpreadsheet,
      title,
      description: value("descricao") || null,
      value_cents,
      telefone: phone,
      nome_do_contato: nameOfContact || null,
      email: emailText.includes("@") ? emailText : null,
      tags: value("etiquetas")
        .split(/[,;|]/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 20),
      source: value("origem") || ORIGEM_DA_PLANILHA,
    });
  }

  return { leads, erros: errors, colunasIgnoradas: columnsIgnored };
}
