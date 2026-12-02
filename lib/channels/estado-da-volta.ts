import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const VALIDADE_DO_ESTADO_MS = 30 * 60 * 1000;

export interface EstadoDaVolta {
  organizationId: string;
  userId: string;
  profileId: string;
  expiraEmMs: number;
}

export const FORMATO_DO_ESTADO = /^[A-Za-z0-9_-]{20,600}\.[0-9a-f]{64}$/;

function secretValid(secret: string): string {
  const s = secret?.trim() ?? "";
  if (s.length < 16)
    throw new Error(
      "INTERNAL_SECRET missing or too short: the connection's return couldn't be verified",
    );
  return s;
}

function subscribe(load: string, secretLocal: string): Buffer {
  return createHmac("sha256", secretLocal).update(load, "utf8").digest();
}

export function emitirEstadoDaVolta(
  data: { organizationId: string; userId: string; profileId: string },
  options: { segredo: string; agora: Date; validadeMs?: number },
): string {
  const secretLocal2 = secretValid(options.segredo);
  const fields = [data.organizationId, data.userId, data.profileId].map((c) => c?.trim() ?? "");
  if (fields.some((c) => !c || c.includes(".")))
    throw new Error("return state with an empty field or a dot");
  const nonce = randomBytes(8).toString("hex");
  const expires = options.agora.getTime() + (options.validadeMs ?? VALIDADE_DO_ESTADO_MS);
  const loadLocal = [...fields, nonce, String(expires)].join(".");
  return `${Buffer.from(loadLocal, "utf8").toString("base64url")}.${subscribe(loadLocal, secretLocal2).toString("hex")}`;
}

export function verificarEstadoDaVolta(
  token: string | null | undefined,
  optionsLocal: { segredo: string; agora: Date },
): EstadoDaVolta | null {
  if (!token || !FORMATO_DO_ESTADO.test(token)) return null;
  const secretLocal3 = secretValid(optionsLocal.segredo);
  const [encoded = "", subscriptionHex = ""] = token.split(".");
  const loadLocal2 = Buffer.from(encoded, "base64url").toString("utf8");
  const expected = subscribe(loadLocal2, secretLocal3);
  const received = Buffer.from(subscriptionHex, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  const fieldsLocal = loadLocal2.split(".");
  if (fieldsLocal.length !== 5) return null;
  const [organizationId = "", userId = "", profileId = "", , expiresText = ""] = fieldsLocal;
  const expiresInMs = Number(expiresText);
  if (!Number.isFinite(expiresInMs) || expiresInMs <= optionsLocal.agora.getTime()) return null;
  return { organizationId, userId, profileId, expiraEmMs: expiresInMs };
}
