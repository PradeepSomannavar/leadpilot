import type { MappedLead } from "@/lib/webhooks/inbound";
import { ehChaveDeAnuncio, normalizePhoneBR } from "@/lib/webhooks/inbound";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function valueLocal(v: unknown): string | null {
  if (Array.isArray(v)) {
    const parts = v.map((x) => str(x)).filter((x): x is string => x !== null);
    return parts.length ? parts.join(", ") : null;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return str(v);
}

interface FieldElementor {
  id: string;
  type: string | null;
  title: string | null;
  value: string | null;
}

interface Sending {
  campos: FieldElementor[];
  formId: string | null;
  formName: string | null;
}

const KEY_OF_FIELD = /^fields\[([^\]]+)\]\[(id|type|title|value)\]$/;

function readSending(payload: unknown): Sending | null {
  if (!isRecord(payload)) return null;

  const byId = new Map<string, Partial<Record<"id" | "type" | "title" | "value", unknown>>>();
  const getLocal = (id: string) => {
    let c = byId.get(id);
    if (!c) byId.set(id, (c = {}));
    return c;
  };

  for (const [key, v] of Object.entries(payload)) {
    const m = KEY_OF_FIELD.exec(key);
    if (m?.[1] && m[2]) getLocal(m[1])[m[2] as "id" | "type" | "title" | "value"] = v;
  }
  if (isRecord(payload.fields)) {
    for (const [id, raw] of Object.entries(payload.fields)) {
      if (!isRecord(raw)) continue;
      const c = getLocal(id);
      for (const p of ["id", "type", "title", "value"] as const) if (p in raw) c[p] = raw[p];
    }
  }

  const fieldsLocal: FieldElementor[] = [];
  for (const [id, c] of byId) {
    fieldsLocal.push({ id, type: str(c.type), title: str(c.title), value: valueLocal(c.value) });
  }

  const ifDeclares = [...byId.entries()].some(([id, c]) => c.id === id && str(c.type) !== null);
  if (!ifDeclares) return null;

  const form = isRecord(payload.form) ? payload.form : {};
  return {
    campos: fieldsLocal,
    formId: str(payload["form[id]"]) ?? str(form.id),
    formName: str(payload["form[name]"]) ?? str(form.name),
  };
}

export function isElementorPayload(payload: unknown): boolean {
  return readSending(payload) !== null;
}

const IDS_OF_NAME = ["name", "nome", "full_name", "fullname", "nome_completo"];
const IDS_OF_PHONE = ["phone", "telefone", "whatsapp", "celular", "phone_number", "tel"];
const IDS_OF_EMAIL = ["email", "e-mail", "mail"];
const LABEL_OF_NAME = /^\s*(seu\s+|your\s+)?(nome|name)\b/i;

function first(
  fieldsLocal2: FieldElementor[],
  ok: (c: FieldElementor) => boolean,
): FieldElementor | null {
  return fieldsLocal2.find((c) => c.value !== null && ok(c)) ?? null;
}

export interface ElementorMapped extends MappedLead {
  externalId: null;
}

export function mapElementorPayload(payload: unknown): ElementorMapped {
  const sending = readSending(payload) ?? { campos: [], formId: null, formName: null };
  const { campos: fieldsLocal3 } = sending;
  const idIn = (list: string[]) => (c: FieldElementor) => list.includes(c.id.toLowerCase());

  const nameLocal =
    first(fieldsLocal3, idIn(IDS_OF_NAME)) ??
    first(fieldsLocal3, (c) => c.type === "text" && c.title !== null && LABEL_OF_NAME.test(c.title));
  const phoneLocal =
    first(fieldsLocal3, (c) => c.type === "tel") ?? first(fieldsLocal3, idIn(IDS_OF_PHONE));
  const email = first(fieldsLocal3, (c) => c.type === "email") ?? first(fieldsLocal3, idIn(IDS_OF_EMAIL));
  const usedItems = new Set([nameLocal?.id, phoneLocal?.id, email?.id]);

  const custom_fields: Record<string, string> = {};
  const source_metadata: Record<string, string> = {};
  for (const c of fieldsLocal3) {
    if (usedItems.has(c.id) || c.value === null) continue;
    const id = c.id.toLowerCase();
    if (id.startsWith("utm_") || ehChaveDeAnuncio(id)) source_metadata[id] = c.value;
    else custom_fields[c.id] = c.value;
  }
  if (sending.formId) custom_fields.elementor_form_id = sending.formId;
  if (sending.formName) custom_fields.elementor_form_name = sending.formName;

  const phone = normalizePhoneBR(phoneLocal?.value);
  if (!phone && phoneLocal?.value) source_metadata.raw_phone = phoneLocal.value;

  return {
    name: nameLocal?.value ?? null,
    phone,
    email: email?.value ?? null,
    custom_fields,
    source_metadata,
    externalId: null,
  };
}
