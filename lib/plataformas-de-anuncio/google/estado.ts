/**
 * O `state` do OAuth do Google Ads — assinado, com prazo, carregando quem
 * pediu a conexão.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { ApiDeConversaoGoogle } from "../types";

export const VALIDADE_DO_ESTADO_MS = 10 * 60 * 1000;

const MINIMUM_SECRET_LENGTH = 16;

export interface EstadoDaConexaoDeAds {
  api: ApiDeConversaoGoogle;
  organizationId: string;
  userId: string;
  nonce: string;
  expiraEmMs: number;

  authSessionId?: string;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(payload, "utf8").digest();
}

function checkSecret(secret: string): string {
  const s = secret?.trim() ?? "";
  if (s.length < MINIMUM_SECRET_LENGTH) {
    throw new Error(
      "INTERNAL_SECRET missing or too short: without it the return from Google can't be verified",
    );
  }
  return s;
}

export function emitirEstado(
  data: { organizationId: string; userId: string; api?: ApiDeConversaoGoogle; authSessionId?: string },
  options: { segredo: string; agora: Date; nonce?: string; validadeMs?: number },
): string {
  const secret = checkSecret(options.segredo);
  const organizationId = data.organizationId?.trim() ?? "";
  const userId = data.userId?.trim() ?? "";
  if (!organizationId || !userId) {
    throw new Error("state precisa de organizationId e userId");
  }
  if (organizationId.includes(".") || userId.includes(".")) {
    throw new Error(
      "organizationId/userId with a dot: the state payload separator wouldn't survive",
    );
  }

  const nonce = options.nonce?.trim() || randomBytes(16).toString("hex");
  const expires = options.agora.getTime() + (options.validadeMs ?? VALIDADE_DO_ESTADO_MS);
  const session = data.authSessionId ? `.${data.authSessionId}` : "";
  const payload = `${organizationId}.${userId}.${nonce}.${expires}.${data.api ?? "google_ads"}${session}`;
  const signature = sign(payload, secret).toString("hex");
  return `${Buffer.from(payload, "utf8").toString("base64url")}.${signature}`;
}


export function verificarEstado(
  token: string | null | undefined,
  options: { segredo: string; agora: Date },
): EstadoDaConexaoDeAds | null {
  if (!token) return null;
  const secret = checkSecret(options.segredo);

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, signatureHex] = parts;
  if (!encodedPayload || !signatureHex) return null;

  let payload: string;
  try {
    payload = Buffer.from(encodedPayload, "base64url").toString("utf8");
  } catch {
    return null;
  }

  const expected = sign(payload, secret);
  const received = Buffer.from(signatureHex, "hex");
  if (received.length !== expected.length) return null;
  if (!timingSafeEqual(received, expected)) return null;

  const fields = payload.split(".");
  if (fields.length < 4 || fields.length > 6) return null;
  const [organizationId, userId, nonce, expiresText, api = "google_ads", authSessionId] = fields;
  if (api !== "google_ads" && api !== "data_manager") return null;
  const expiresAtMs = Number(expiresText);
  if (!organizationId || !userId || !nonce || !Number.isFinite(expiresAtMs)) return null;
  if (options.agora.getTime() > expiresAtMs) return null;

  return { organizationId, userId, nonce, expiraEmMs: expiresAtMs, api, ...(authSessionId ? { authSessionId } : {}) };
}
