



export interface ConfigPasskey {

  disponivel: boolean;

  rpId?: string;

  rpOrigins?: string[];
}

export const ENV_PASSKEY_LIGADO = "MFA_WEBAUTHN_ENROLL_ENABLED";
export const ENV_RP_ID = "MFA_WEBAUTHN_RP_ID";
export const ENV_RP_ORIGINS = "MFA_WEBAUTHN_RP_ORIGINS";

function parseOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\s]+/)
    .map((o) => o.trim())
    .filter(Boolean);
}


export function configPasskeyDoAmbiente(
  env: Record<string, string | undefined>,
): ConfigPasskey {
  const on = env[ENV_PASSKEY_LIGADO]?.trim() === "true";
  if (!on) return { disponivel: false };
  const rpId = env[ENV_RP_ID]?.trim();
  if (!rpId) return { disponivel: false };
  return { disponivel: true, rpId, rpOrigins: parseOrigins(env[ENV_RP_ORIGINS]) };
}



export interface FatorVerificavel {
  factor_type?: string;
  status?: string;
}


export function temSegundoFatorVerificado(
  factors?: FatorVerificavel[] | null,
): boolean {
  if (!factors) return false;
  return factors.some(
    (f) =>
      (f.factor_type === "totp" || f.factor_type === "webauthn") &&
      f.status === "verified",
  );
}



function bytesToBase64url(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Buffer.from(u8).toString("base64url");
}


export function base64urlParaBytes(str: string): Uint8Array {
  return new Uint8Array(Buffer.from(str, "base64url"));
}

export interface OpcoesCriacaoTransportaveis {

  publicKey: Record<string, unknown> & {
    challenge: string;
    user: { id: string; name?: string; displayName?: string };
    excludeCredentials?: { type?: string; id: string; transports?: string[] }[];
  };
}


export function serializarOpcoesCriacao(
  publicKey: Record<string, unknown> & {
    challenge: Uint8Array;
    user: { id: ArrayBuffer | Uint8Array; name?: string; displayName?: string };
    excludeCredentials?: { id: ArrayBuffer | Uint8Array; type?: string }[];
  },
): OpcoesCriacaoTransportaveis["publicKey"] {
  return {
    ...publicKey,
    challenge: bytesToBase64url(publicKey.challenge),
    user: {
      ...publicKey.user,
      id: bytesToBase64url(publicKey.user.id),
    },
    excludeCredentials: publicKey.excludeCredentials?.map((c) => ({
      ...c,
      id: bytesToBase64url(c.id),
    })),
  };
}


export function desserializarOpcoesCriacao(
  publicKey: OpcoesCriacaoTransportaveis["publicKey"],
): Record<string, unknown> & {
  challenge: Uint8Array;
  user: { id: Uint8Array; name?: string; displayName?: string };
} {
  return {
    ...publicKey,
    challenge: base64urlParaBytes(publicKey.challenge),
    user: {
      ...publicKey.user,
      id: base64urlParaBytes(publicKey.user.id),
    },
    excludeCredentials: publicKey.excludeCredentials?.map((c) => ({
      ...c,
      id: base64urlParaBytes(c.id),
    })),
  };
}


export interface CredencialDeRegistroJSON {
  id: string;
  rawId?: string;
  type: string;
  response: {
    clientDataJSON: string;
    attestationObject: string;
  };
  clientExtensionResults?: Record<string, unknown>;
  authenticatorAttachment?: string | null;
}


export function reconstruirCredencialDeRegistro(
  json: CredencialDeRegistroJSON,
): {
  id: string;
  rawId: Uint8Array;
  type: string;
  response: { clientDataJSON: Uint8Array; attestationObject: Uint8Array };
  getClientExtensionResults: () => Record<string, unknown>;
  authenticatorAttachment?: string | null;
} {
  return {
    id: json.id,
    rawId: base64urlParaBytes(json.rawId ?? json.id),
    type: json.type,
    response: {
      clientDataJSON: base64urlParaBytes(json.response.clientDataJSON),
      attestationObject: base64urlParaBytes(json.response.attestationObject),
    },
    getClientExtensionResults: () => json.clientExtensionResults ?? {},
    authenticatorAttachment: json.authenticatorAttachment,
  };
}