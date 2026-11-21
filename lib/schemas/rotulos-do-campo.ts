import type { CustomFieldDef } from "@/lib/schemas/settings";

/** O RÓTULO de cada tipo de campo personalizado — FONTE ÚNICA (issue #3095). */
export const ROTULOS_DO_TIPO: Record<CustomFieldDef["type"], string> = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  currency: "Currency (BRL)",
  date: "Date",
  select: "Single-choice list",
  multiselect: "Multiple-choice list",
  searchable_select: "Searchable list",
  boolean: "Yes or no",
  email: "Email",
  phone: "Phone",
  url: "Link (URL)",
  file: "File",
};

/** O rótulo já traduzido, para as telas. */
export function rotuloDoTipo(tipo: CustomFieldDef["type"], t: (texto: string) => string, moeda?: string): string {
  if (tipo === "currency" && moeda) return `${t("Currency")} (${moeda})`;
  return t(ROTULOS_DO_TIPO[tipo]);
}
