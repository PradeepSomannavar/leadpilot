
import type { CustomFieldDef } from "@/lib/schemas/settings";


export interface OpcaoPesquisavel {
  value: string;
  label: string;
  aliases?: string[];
}


export const TIPO_DA_LISTA_PESQUISAVEL = "searchable_select" as const;


export function normalizarParaBusca(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}


function termosOfOption(option: OpcaoPesquisavel): string[] {
  const terms = [option.value, option.label, ...(option.aliases ?? [])]
    .map(normalizarParaBusca)
    .filter((t) => t.length > 0);
  return Array.from(new Set(terms));
}


export function opcoesDoCampo(field: Pick<CustomFieldDef, "options">): OpcaoPesquisavel[] {
  return (field.options ?? []).map((o) => ({
    value: o.value,
    label: o.label,
    ...(o.aliases === undefined ? {} : { aliases: o.aliases }),
  }));
}


export function buscarOpcoes(
  options: OpcaoPesquisavel[],
  term: string,
  limit = 20,
): OpcaoPesquisavel[] {
  const target = normalizarParaBusca(term);
  if (target.length === 0) return options.slice(0, Math.max(0, limit));
  const prefix: OpcaoPesquisavel[] = [];
  const contains: OpcaoPesquisavel[] = [];
  for (const option of options) {
    const terms = termosOfOption(option);
    if (terms.some((t) => t.startsWith(target))) prefix.push(option);
    else if (terms.some((t) => t.includes(target))) contains.push(option);
  }
  return [...prefix, ...contains].slice(0, Math.max(0, limit));
}


export function valorCanonico(
  options: OpcaoPesquisavel[],
  entry: string,
): string | null {
  const target = normalizarParaBusca(entry);
  if (target.length === 0) return null;
  const found = options.find((o) => termosOfOption(o).includes(target));
  return found ? found.value : null;
}


export type ResultadoDoValor =
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "fora_da_lista" };


function empty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}


function valueOfOneItem(
  field: Pick<CustomFieldDef, "options" | "allow_new">,
  item: unknown,
): ResultadoDoValor {
  if (typeof item !== "string") {


    return field.allow_new === true ? { ok: true, valor: item } : { ok: false, motivo: "fora_da_lista" };
  }
  const canonical = valorCanonico(opcoesDoCampo(field), item);
  if (canonical !== null) return { ok: true, valor: canonical };
  return field.allow_new === true
    ? { ok: true, valor: item.trim() }
    : { ok: false, motivo: "fora_da_lista" };
}


export function validarValorPesquisavel(
  field: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple">,
  value: unknown,
): ResultadoDoValor {
  if (field.type !== TIPO_DA_LISTA_PESQUISAVEL) return { ok: true, valor: value };

  if (field.multiple === true) {

    if (value === undefined || value === null) return { ok: true, valor: value };
    if (Array.isArray(value) && value.length === 0) return { ok: true, valor: [] };


    const items = Array.isArray(value) ? value : [value];
    const canonicalItems: unknown[] = [];
    for (const item of items) {
      const r = valueOfOneItem(field, item);
      if (!r.ok) return r;
      if (!canonicalItems.includes(r.valor)) canonicalItems.push(r.valor);
    }
    return { ok: true, valor: canonicalItems };
  }

  if (empty(value)) return { ok: true, valor: value };
  return valueOfOneItem(field, value);
}


export function importarOpcoesCsv(
  optionsCurrentItems: OpcaoPesquisavel[],
  text: string,
): { opcoes: OpcaoPesquisavel[]; adicionadas: OpcaoPesquisavel[]; ignoradas: string[] } {
  const seenItems = new Set(optionsCurrentItems.flatMap((o) => termosOfOption(o)));
  const added: OpcaoPesquisavel[] = [];
  const ignored: string[] = [];

  for (const row of text.split(/\r?\n/)) {
    const raw = row.trim();
    if (raw.length === 0) continue;
    const columns = raw.split(",").map((c) => c.trim());
    const value = columns[0] ?? "";
    if (value.length === 0) continue;


    if (normalizarParaBusca(value) === "value") continue;

    const label = (columns[1] ?? "").length > 0 ? columns[1]! : value;
    const aliases = (columns[2] ?? "")
      .split(";")
      .map((a) => a.trim())
      .filter((a) => a.length > 0);

    const newLocal: OpcaoPesquisavel = { value, label, ...(aliases.length > 0 ? { aliases } : {}) };


    if (termosOfOption(newLocal).some((t) => seenItems.has(t))) {
      ignored.push(value);
      continue;
    }
    for (const t of termosOfOption(newLocal)) seenItems.add(t);
    added.push(newLocal);
  }

  return { opcoes: [...optionsCurrentItems, ...added], adicionadas: added, ignoradas: ignored };
}


export function exportarOpcoesCsv(options: OpcaoPesquisavel[]): string {
  const rows = ["value,label,apelidos"];
  for (const option of options) {
    rows.push(`${option.value},${option.label},${(option.aliases ?? []).join(";")}`);
  }
  return `${rows.join("\n")}\n`;
}


const TYPES_WITH_OPTIONS = new Set<string>(["select", "multiselect", TIPO_DA_LISTA_PESQUISAVEL]);


export type ResultadoCanonico =
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "fora_da_lista"; item: string };


export function canonizarValorDoCampo(
  def: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple">,
  raw: unknown,
): ResultadoCanonico {
  if (!TYPES_WITH_OPTIONS.has(def.type)) return { ok: true, valor: raw };
  if (!def.options || def.options.length === 0) return { ok: true, valor: raw };


  const list =
    def.type === "multiselect" ||
    (def.type === TIPO_DA_LISTA_PESQUISAVEL && def.multiple === true);


  const field = {
    options: def.options,
    allow_new: def.type === TIPO_DA_LISTA_PESQUISAVEL && def.allow_new === true,
  };
  const options = opcoesDoCampo(field);

  const ofItem = (item: unknown): ResultadoCanonico => {
    const r = valueOfOneItem(field, item);
    return r.ok ? r : { ok: false, motivo: "fora_da_lista", item: String(item).trim() };
  };

  if (!list) {
    if (empty(raw)) return { ok: true, valor: raw };
    return ofItem(raw);
  }

  if (raw === undefined || raw === null) return { ok: true, valor: raw };
  let items: unknown[];
  if (Array.isArray(raw)) items = raw;
  else if (typeof raw === "string") {
    if (raw.trim() === "") return { ok: true, valor: [] };


    items = valorCanonico(options, raw) !== null ? [raw] : raw.split(",");
  } else items = [raw];

  const canonicalItems: unknown[] = [];
  for (const item of items) {
    if (typeof item === "string" && item.trim() === "") continue;
    const r = ofItem(item);
    if (!r.ok) return r;
    if (!canonicalItems.includes(r.valor)) canonicalItems.push(r.valor);
  }
  return { ok: true, valor: canonicalItems };
}


export interface RecusaDeOpcao {
  campo: string;
  motivo: "fora_da_lista";
  valor: string;
}


export function canonizarCamposDoFunil(
  defs: ReadonlyArray<Pick<CustomFieldDef, "key" | "type" | "options" | "allow_new" | "multiple">>,
  fields: Record<string, unknown>,
): { mudados: Record<string, unknown>; recusas: RecusaDeOpcao[] } {
  const changed: Record<string, unknown> = {};
  const rejections: RecusaDeOpcao[] = [];
  for (const def of defs) {
    if (!Object.prototype.hasOwnProperty.call(fields, def.key)) continue;
    const raw = fields[def.key];
    const r = canonizarValorDoCampo(def, raw);
    if (!r.ok) rejections.push({ campo: def.key, motivo: r.motivo, valor: r.item });
    else if (JSON.stringify(r.valor) !== JSON.stringify(raw)) changed[def.key] = r.valor;
  }
  return { mudados: changed, recusas: rejections };
}
