
/** Links públicos separados por finalidade; falta de segredo recusa, nunca usa piso conhecido. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export type LinkPurpose = "abertura" | "descadastro";
export interface CadenceLinkPayload {
  enrollment_id: string;
  organization_id: string;
  cadence_id: string;
  lead_id: string;
  passo_id: string;
}
export interface UnsubscribeLinkPayload {
  destinatario_id: string;
}

const openingSchema = z.object({
  enrollment_id: z.string().uuid(), organization_id: z.string().uuid(),
  cadence_id: z.string().uuid(), lead_id: z.string().uuid(), passo_id: z.string().min(1).max(200),
  finalidade: z.literal("abertura"),
}).strict();
const unsubscribeSchema = z.object({
  destinatario_id: z.string().uuid(), finalidade: z.literal("descadastro"),
}).strict();

function signature(body: string, purpose: LinkPurpose): Buffer | null {
  const secret = process.env.INTERNAL_SECRET;
  if (!secret?.trim()) return null;
  return createHmac("sha256", secret).update(`cadencias:v1:${purpose}:${body}`).digest();
}

export function signCadenceLink(payload: CadenceLinkPayload, purpose: "abertura"): string;
export function signCadenceLink(payload: UnsubscribeLinkPayload, purpose: "descadastro"): string;
export function signCadenceLink(payload: CadenceLinkPayload | UnsubscribeLinkPayload, purpose: LinkPurpose): string {
  const body = Buffer.from(JSON.stringify({ ...payload, finalidade: purpose })).toString("base64url");
  const sig = signature(body, purpose);
  if (!sig) throw new Error("cadencia_link_secret_missing");
  return `${body}.${sig.toString("base64url")}`;
}

export function verifyCadenceLink(token: string, purpose: "abertura"): CadenceLinkPayload | null;
export function verifyCadenceLink(token: string, purpose: "descadastro"): UnsubscribeLinkPayload | null;
export function verifyCadenceLink(token: string, purpose: LinkPurpose): CadenceLinkPayload | UnsubscribeLinkPayload | null {
  if (token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, encoded] = parts;
  if (!body || !encoded) return null;
  const expected = signature(body, purpose);
  if (!expected) return null;
  try {
    const provided = Buffer.from(encoded, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
    const content: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (purpose === "descadastro") {
      const unsubscribe = unsubscribeSchema.safeParse(content);
      return unsubscribe.success ? { destinatario_id: unsubscribe.data.destinatario_id } : null;
    }
    const parsed = openingSchema.safeParse(content);
    if (!parsed.success) return null;
    const { finalidade: _purpose, ...payload } = parsed.data;
    return payload;
  } catch { return null; }
}
