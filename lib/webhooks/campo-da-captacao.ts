import {
  customFieldSchema,
  MAX_CAMPOS_DO_NEGOCIO,
  type CustomFieldDef,
} from "@/lib/schemas/settings";

export const TIPOS_CADASTRAVEIS_DA_CAPTACAO = [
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

export type TipoCadastravel = (typeof TIPOS_CADASTRAVEIS_DA_CAPTACAO)[number];

export const MAX_CAMPOS_DO_FUNIL = MAX_CAMPOS_DO_NEGOCIO;

export function chaveCadastravel(keyLocal: string): boolean {
  return customFieldSchema.shape.key.safeParse(keyLocal).success;
}

export function rotuloSugerido(keyLocal2: string): string {
  const text = keyLocal2.replace(/^_+/, "").replace(/[_-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : keyLocal2;
}

export function tipoSugerido(value: unknown): TipoCadastravel {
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

export type ResultadoDoNovoCampo =
  | { ok: true; fields: CustomFieldDef[] }
  | { ok: false; motivo: "chave_invalida" | "ja_cadastrado" | "limite" | "rotulo_vazio" };

export function comNovoCampo(
  currentItems: CustomFieldDef[],
  keyLocal3: string,
  labelLocal: string,
  typeLocal: TipoCadastravel,
): ResultadoDoNovoCampo {
  if (!chaveCadastravel(keyLocal3)) return { ok: false, motivo: "chave_invalida" };
  const label = labelLocal.trim().slice(0, 80);
  if (!label) return { ok: false, motivo: "rotulo_vazio" };
  if (currentItems.some((c) => c.key === keyLocal3)) return { ok: false, motivo: "ja_cadastrado" };
  const ofDeal = currentItems.filter((c) => c.escopo !== "contato").length;
  if (ofDeal >= MAX_CAMPOS_DO_FUNIL) return { ok: false, motivo: "limite" };
  return { ok: true, fields: [...currentItems, { key: keyLocal3, label, type: typeLocal }] };
}
