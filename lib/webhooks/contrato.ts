import type { z } from "zod";

export type LeituraDeEnvelope<T> =
  | { ok: true; envelope: T }
  | { ok: false; motivo: "json_invalido" | "contrato_violado"; campos: string[] };

export function camposForaDoContrato(errorLocal: z.ZodError): string[] {
  const seenItems = new Set(errorLocal.issues.map((i) => (i.path.length > 0 ? i.path.join(".") : "(raiz)")));
  return [...seenItems];
}

export function conferirEnvelope<T>(value: unknown, schema: z.ZodType<T>): LeituraDeEnvelope<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    return { ok: false, motivo: "contrato_violado", campos: camposForaDoContrato(r.error) };
  }
  return { ok: true, envelope: r.data };
}

export function lerEnvelope<T>(rawBody: string, schema: z.ZodType<T>): LeituraDeEnvelope<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(rawBody);
  } catch {
    return { ok: false, motivo: "json_invalido", campos: [] };
  }
  return conferirEnvelope(raw, schema);
}
