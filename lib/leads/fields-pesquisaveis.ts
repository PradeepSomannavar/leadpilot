
import type { CustomFieldDef } from "@/lib/schemas/settings";


export interface SearchableOption {
  value: string;
  label: string;
  aliases?: string[];
}


export const SEARCHABLE_LIST_TYPE = "searchable_select" as const;


export function normalizeForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}


function termosOfOption(option: SearchableOption): string[] {
  const terms = [option.value, option.label, ...(option.aliases ?? [])]
    .map(normalizeForSearch)
    .filter((t) => t.length > 0);
  return Array.from(new Set(terms));
}


export function fieldOptions(field: Pick<CustomFieldDef, "options">): SearchableOption[] {
  return (field.options ?? []).map((o) => ({
    value: o.value,
    label: o.label,
    ...(o.aliases === undefined ? {} : { aliases: o.aliases }),
  }));
}


export function searchOptions(
  options: SearchableOption[],
  term: string,
  limit = 20,
): SearchableOption[] {
  const target = normalizeForSearch(term);
  if (target.length === 0) return options.slice(0, Math.max(0, limit));
  const prefix: SearchableOption[] = [];
  const contains: SearchableOption[] = [];
  for (const option of options) {
    const terms = termosOfOption(option);
    if (terms.some((t) => t.startsWith(target))) prefix.push(option);
    else if (terms.some((t) => t.includes(target))) contains.push(option);
  }
  return [...prefix, ...contains].slice(0, Math.max(0, limit));
}


export function canonicalValue(
  options: SearchableOption[],
  entry: string,
): string | null {
  const target = normalizeForSearch(entry);
  if (target.length === 0) return null;
  const found = options.find((o) => termosOfOption(o).includes(target));
  return found ? found.value : null;
}


export type ValueResult =
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "fora_da_lista" };


function empty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}


function valueOfOneItem(
  field: Pick<CustomFieldDef, "options" | "allow_new">,
  item: unknown,
): ValueResult {
  if (typeof item !== "string") {


    return field.allow_new === true ? { ok: true, valor: item } : { ok: false, motivo: "fora_da_lista" };
  }
  const canonical = canonicalValue(fieldOptions(field), item);
  if (canonical !== null) return { ok: true, valor: canonical };
  return field.allow_new === true
    ? { ok: true, valor: item.trim() }
    : { ok: false, motivo: "fora_da_lista" };
}


export function validateSearchableValue(
  field: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple">,
  value: unknown,
): ValueResult {
  if (field.type !== SEARCHABLE_LIST_TYPE) return { ok: true, valor: value };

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


export function importCsvOptions(
  optionsCurrentItems: SearchableOption[],
  text: string,
): { opcoes: SearchableOption[]; adicionadas: SearchableOption[]; ignoradas: string[] } {
  const seenItems = new Set(optionsCurrentItems.flatMap((o) => termosOfOption(o)));
  const added: SearchableOption[] = [];
  const ignored: string[] = [];

  for (const row of text.split(/\r?\n/)) {
    const raw = row.trim();
    if (raw.length === 0) continue;
    const columns = raw.split(",").map((c) => c.trim());
    const value = columns[0] ?? "";
    if (value.length === 0) continue;


    if (normalizeForSearch(value) === "value") continue;

    const label = (columns[1] ?? "").length > 0 ? columns[1]! : value;
    const aliases = (columns[2] ?? "")
      .split(";")
      .map((a) => a.trim())
      .filter((a) => a.length > 0);

    const newLocal: SearchableOption = { value, label, ...(aliases.length > 0 ? { aliases } : {}) };


    if (termosOfOption(newLocal).some((t) => seenItems.has(t))) {
      ignored.push(value);
      continue;
    }
    for (const t of termosOfOption(newLocal)) seenItems.add(t);
    added.push(newLocal);
  }

  return { opcoes: [...optionsCurrentItems, ...added], adicionadas: added, ignoradas: ignored };
}


export function exportCsvOptions(options: SearchableOption[]): string {
  const rows = ["value,label,apelidos"];
  for (const option of options) {
    rows.push(`${option.value},${option.label},${(option.aliases ?? []).join(";")}`);
  }
  return `${rows.join("\n")}\n`;
}


const TYPES_WITH_OPTIONS = new Set<string>(["select", "multiselect", SEARCHABLE_LIST_TYPE]);


export type CanonicalResult =
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "fora_da_lista"; item: string };


export function canonicalizeFieldValue(
  def: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple">,
  raw: unknown,
): CanonicalResult {
  if (!TYPES_WITH_OPTIONS.has(def.type)) return { ok: true, valor: raw };
  if (!def.options || def.options.length === 0) return { ok: true, valor: raw };


  const list =
    def.type === "multiselect" ||
    (def.type === SEARCHABLE_LIST_TYPE && def.multiple === true);


  const field = {
    options: def.options,
    allow_new: def.type === SEARCHABLE_LIST_TYPE && def.allow_new === true,
  };
  const options = fieldOptions(field);

  const ofItem = (item: unknown): CanonicalResult => {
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


    items = canonicalValue(options, raw) !== null ? [raw] : raw.split(",");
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


export interface OptionRejection {
  campo: string;
  motivo: "fora_da_lista";
  valor: string;
}


export function canonicalizePipelineFields(
  defs: ReadonlyArray<Pick<CustomFieldDef, "key" | "type" | "options" | "allow_new" | "multiple">>,
  fields: Record<string, unknown>,
): { mudados: Record<string, unknown>; recusas: OptionRejection[] } {
  const changed: Record<string, unknown> = {};
  const rejections: OptionRejection[] = [];
  for (const def of defs) {
    if (!Object.prototype.hasOwnProperty.call(fields, def.key)) continue;
    const raw = fields[def.key];
    const r = canonicalizeFieldValue(def, raw);
    if (!r.ok) rejections.push({ campo: def.key, motivo: r.motivo, valor: r.item });
    else if (JSON.stringify(r.valor) !== JSON.stringify(raw)) changed[def.key] = r.valor;
  }
  return { mudados: changed, recusas: rejections };
}
