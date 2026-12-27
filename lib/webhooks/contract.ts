import type { z } from "zod";

export type EnvelopeReadResult<T> =
  | { ok: true; envelope: T }
  | { ok: false; motivo: "json_invalido" | "contrato_violado"; campos: string[] };

export function fieldsOutsideContract(errorLocal: z.ZodError): string[] {
  const seenItems = new Set(errorLocal.issues.map((i) => (i.path.length > 0 ? i.path.join(".") : "(raiz)")));
  return [...seenItems];
}

export function checkEnvelope<T>(value: unknown, schema: z.ZodType<T>): EnvelopeReadResult<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    return { ok: false, motivo: "contrato_violado", campos: fieldsOutsideContract(r.error) };
  }
  return { ok: true, envelope: r.data };
}

export function readEnvelope<T>(rawBody: string, schema: z.ZodType<T>): EnvelopeReadResult<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(rawBody);
  } catch {
    return { ok: false, motivo: "json_invalido", campos: [] };
  }
  return checkEnvelope(raw, schema);
}
