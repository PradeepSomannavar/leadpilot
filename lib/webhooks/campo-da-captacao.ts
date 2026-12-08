import {
  customFieldSchema,
  MAX_DEAL_FIELDS,
  type CustomFieldDef,
} from "@/lib/schemas/settings";

export const REGISTRABLE_LEAD_CAPTURE_TYPES = [
  "text",
  "textarea",
  "number",
  "currency",
  "date",
  "email",
  "phone",
  "url",
  "boolean",
] as const satisfies readonly CustomFieldDef["type"][];

export type RegistrableType = (typeof REGISTRABLE_LEAD_CAPTURE_TYPES)[number];

export const MAX_PIPELINE_FIELDS = MAX_DEAL_FIELDS;

export function registrableKey(keyLocal: string): boolean {
  return customFieldSchema.shape.key.safeParse(keyLocal).success;
}

export function suggestedLabel(keyLocal2: string): string {
  const text = keyLocal2.replace(/^_+/, "").replace(/[_-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : keyLocal2;
}

export function suggestedType(value: unknown): RegistrableType {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  if (typeof value !== "string") return "text";
  const v = value.trim();
  if (v === "true" || v === "false") return "boolean";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "email";
  if (/^https?:\/\/\S+$/i.test(v)) return "url";
  if (/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(v)) return "date";
  const digits = v.replace(/\D/g, "");
  if (/^\+?[\d\s().-]+$/.test(v) && digits.length >= 8) return "phone";
  if (/^-?\d+(?:[.,]\d+)?$/.test(v)) return "number";
  if (v.length > 80 || v.includes("\n")) return "textarea";
  return "text";
}

export type NewFieldResult =
  | { ok: true; fields: CustomFieldDef[] }
  | { ok: false; motivo: "chave_invalida" | "ja_cadastrado" | "limite" | "rotulo_vazio" };

export function withNewField(
  currentItems: CustomFieldDef[],
  keyLocal3: string,
  labelLocal: string,
  typeLocal: RegistrableType,
): NewFieldResult {
  if (!registrableKey(keyLocal3)) return { ok: false, motivo: "chave_invalida" };
  const label = labelLocal.trim().slice(0, 80);
  if (!label) return { ok: false, motivo: "rotulo_vazio" };
  if (currentItems.some((c) => c.key === keyLocal3)) return { ok: false, motivo: "ja_cadastrado" };
  const ofDeal = currentItems.filter((c) => c.escopo !== "contato").length;
  if (ofDeal >= MAX_PIPELINE_FIELDS) return { ok: false, motivo: "limite" };
  return { ok: true, fields: [...currentItems, { key: keyLocal3, label, type: typeLocal }] };
}
