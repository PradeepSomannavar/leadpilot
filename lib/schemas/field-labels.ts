import type { CustomFieldDef } from "@/lib/schemas/settings";

export const TYPE_LABELS: Record<CustomFieldDef["type"], string> = {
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

export function typeLabel(type: CustomFieldDef["type"], t: (textLocal: string) => string, currencyLocal?: string): string {
  if (type === "currency" && currencyLocal) return `${t("Currency")} (${currencyLocal})`;
  return t(TYPE_LABELS[type]);
}
