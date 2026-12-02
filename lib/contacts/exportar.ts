import type { ModoDeEtiqueta } from "@/lib/inbox/marcador-da-conversa";
import { marcadoresEscolhidos } from "@/lib/inbox/marcador-da-conversa";

export const COLUNAS_DO_CSV = [
  "name",
  "display_name",
  "email",
  "phone_number",
  "cpf",
  "birthdate",
  "tags",
] as const;

export type FormatoDeExport = "csv" | "vcf";

export interface ContatoParaExportar {
  name?: string | null;
  display_name?: string | null;
  email?: string | null;
  phone_number?: string | null;
  cpf?: string | null;
  birthdate?: string | null;
  tags?: readonly string[] | null;
}

function neutralizeFormula(excerpt: string): string {
  return /^[=+\-@\t\r]/.test(excerpt) && !/^\+\d+$/.test(excerpt) ? `'${excerpt}` : excerpt;
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "string" ? value : String(value);
  const text = raw.split(/(?<=[;,\n\r])/).map(neutralizeFormula).join("");
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export const CABECALHO_DO_CSV = COLUNAS_DO_CSV.join(",");

export function linhaDoCsv(contact: ContatoParaExportar): string {
  const tags = (contact.tags ?? []).filter((tag) => tag !== "").join(";");
  return [
    contact.name,
    contact.display_name,
    contact.email,
    contact.phone_number,
    contact.cpf,
    contact.birthdate,
    tags,
  ]
    .map(csvEscape)
    .join(",");
}

export function csvDosContatos(contacts: readonly ContatoParaExportar[]): string {
  const rows = [CABECALHO_DO_CSV, ...contacts.map(linhaDoCsv)];
  return `\uFEFF${rows.join("\n")}\n`;
}

function valueOfCard(valueLocal: string | null | undefined): string {
  return (valueLocal ?? "").replace(/[\r\n]+/g, " ").trim();
}

export function vcardDoContato(contactLocal: ContatoParaExportar): string | null {
  const nameLocal = valueOfCard(contactLocal.name) || valueOfCard(contactLocal.display_name);
  const phone = valueOfCard(contactLocal.phone_number);
  const email = valueOfCard(contactLocal.email);
  const identity = nameLocal || phone || email;
  if (!identity) return null;

  const rowsLocal = ["BEGIN:VCARD", "VERSION:3.0", `FN:${identity}`];
  if (phone) rowsLocal.push(`TEL;TYPE=CELL,VOICE:${phone}`);
  if (email) rowsLocal.push(`EMAIL;TYPE=INTERNET:${email}`);
  rowsLocal.push("END:VCARD");
  return `${rowsLocal.join("\n")}\n`;
}

export function vcardsDosContatos(contactsLocal: readonly ContatoParaExportar[]): string {
  return contactsLocal
    .map(vcardDoContato)
    .filter((card): card is string => card !== null)
    .join("");
}

export function nomeDoArquivo(format: FormatoDeExport, today: Date = new Date()): string {
  return `contatos-${today.toISOString().slice(0, 10)}.${format}`;
}

export interface FiltrosDaTela {
  search?: string;
  tags?: readonly string[];
  tagMode?: ModoDeEtiqueta;
  source?: string;
  pessoais?: boolean;
  order_by?: string;
  order_dir?: "asc" | "desc";
}

export function queryDaExportacao(
  formatLocal: FormatoDeExport,
  filters: FiltrosDaTela,
): string {
  const qs = new URLSearchParams();
  qs.set("formato", formatLocal);
  if (filters.search) qs.set("search", filters.search);
  for (const marker of marcadoresEscolhidos(filters.tags ?? [])) qs.append("tag", marker);
  if (filters.tagMode === "ou") qs.set("modo", "ou");
  if (filters.source) qs.set("source", filters.source);
  if (filters.pessoais) qs.set("pessoais", "true");
  if (filters.order_by) qs.set("order_by", filters.order_by);
  if (filters.order_dir) qs.set("order_dir", filters.order_dir);
  return qs.toString();
}
