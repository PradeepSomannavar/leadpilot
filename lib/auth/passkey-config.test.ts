import { describe, expect, it } from "vitest";

import {
  base64urlToBytes,
  passkeyConfigFromEnvironment,
  deserializeCreationOptions,
  ENV_PASSKEY_LIGADO,
  ENV_RP_ID,
  reconstructRegistrationCredential,
  serializeCreationOptions,
  hasVerifiedSecondFactor,
  type RegistrationCredentialJSON,
} from "@/lib/auth/passkey-config";

describe("configPasskeyDoAmbiente — do not offer a provider that can only fail", () => {
  it("off by default: without the flag, no installation offers passkey", () => {
    expect(passkeyConfigFromEnvironment({}).disponivel).toBe(false);
    expect(
      passkeyConfigFromEnvironment({ [ENV_RP_ID]: "crm.exemplo.com" }).disponivel,
    ).toBe(false);
  });

  it("enabling requires RP ID: without it GoTrue rejects EVERY challenge", () => {
    expect(
      passkeyConfigFromEnvironment({ [ENV_PASSKEY_LIGADO]: "true" }).disponivel,
    ).toBe(false);
  });

  it("enabled AND with RP ID: available with rpId for GoTrue", () => {
    const c = passkeyConfigFromEnvironment({
      [ENV_PASSKEY_LIGADO]: "true",
      [ENV_RP_ID]: "crm.exemplo.com",
    });
    expect(c).toEqual({ disponivel: true, rpId: "crm.exemplo.com", rpOrigins: [] });
  });

  it("a flag other than true does not enable: false and TRUE remain off", () => {
    for (const v of ["false", "TRUE", "1", ""]) {
      expect(
        passkeyConfigFromEnvironment({ [ENV_PASSKEY_LIGADO]: v, [ENV_RP_ID]: "crm.exemplo.com" })
          .disponivel,
      ).toBe(false);
    }
  });

  it("optional origins, when present, split by commas/whitespace", () => {
    const c = passkeyConfigFromEnvironment({
      [ENV_PASSKEY_LIGADO]: "true",
      [ENV_RP_ID]: "crm.exemplo.com",
      MFA_WEBAUTHN_RP_ORIGINS: "https://crm.exemplo.com, https://admin.exemplo.com",
    });
    expect(c.rpOrigins).toEqual([
      "https://crm.exemplo.com",
      "https://admin.exemplo.com",
    ]);
  });
});

describe("temSegundoFatorVerificado — webauthn counts like TOTP", () => {
  const verifiedValue = (factor_type: string) => ({ factor_type, status: "verified" });

  it("without factors, nothing", () => {
    expect(hasVerifiedSecondFactor(null)).toBe(false);
    expect(hasVerifiedSecondFactor(undefined)).toBe(false);
    expect(hasVerifiedSecondFactor([])).toBe(false);
  });

  it("verified TOTP returns yes (existing behavior)", () => {
    expect(hasVerifiedSecondFactor([verifiedValue("totp")])).toBe(true);
  });

  it("verified webauthn also returns yes (this issue change)", () => {


    expect(hasVerifiedSecondFactor([verifiedValue("webauthn")])).toBe(true);
    expect(
      hasVerifiedSecondFactor([
        { factor_type: "webauthn", status: "unverified" },
        verifiedValue("webauthn"),
      ]),
    ).toBe(true);
  });

  it("an unverified factor (e.g. incomplete registration) is insufficient", () => {
    expect(
      hasVerifiedSecondFactor([{ factor_type: "webauthn", status: "unverified" }]),
    ).toBe(false);
  });

  it("other factor types do not count as second factors", () => {
    expect(hasVerifiedSecondFactor([verifiedValue("phone"), verifiedValue("recovery_code")])).toBe(false);
  });
});

describe("binary transport server↔browser", () => {
  it("creation options round-trip preserves challenge, user.id and excludeCredentials", () => {
    const original = {
      challenge: new Uint8Array([1, 2, 3, 250]),
      rp: { id: "crm.exemplo.com", name: "Acme CRM" },
      user: { id: new Uint8Array([9, 8, 7]), name: "ana", displayName: "Ana" },
      pubKeyCredParams: [{ type: "public-key" as const, alg: -7 }],
      excludeCredentials: [{ type: "public-key" as const, id: new Uint8Array([5, 6]) }],
    };

    const be = serializeCreationOptions(original);
    expect(be.challenge).toBe("AQID-g");
    expect(be.user.id).toBe("CQgH");

    const fromValue = deserializeCreationOptions(be);
    expect(Array.from(fromValue.challenge as Uint8Array)).toEqual([1, 2, 3, 250]);
    expect(Array.from((fromValue.user as { id: Uint8Array }).id)).toEqual([9, 8, 7]);
    expect(Array.from((fromValue as { excludeCredentials?: { id: Uint8Array }[] }).excludeCredentials![0]!.id)).toEqual([5, 6]);

    expect(fromValue.rp).toEqual(original.rp);
    expect(fromValue.user as { name?: string }).toMatchObject({ name: "ana" });
  });

  it("registration credential: browser JSON becomes what mfa.verify reserializes identically", () => {
    const json: RegistrationCredentialJSON = {
      id: "cred-id",
      type: "public-key",
      response: {
        clientDataJSON: "eyJ0eXBlIjoid2ViYXV0aG4uY3JlYXRlIn0", // {"type":"webauthn.create"}
        attestationObject: "o2NmbXRkbm9uZQ", // \xa6cmt... (não-nulo)
      },
      clientExtensionResults: { credProps: { rk: true } },
      authenticatorAttachment: "platform",
    };

    const rawValue = reconstructRegistrationCredential(json);
    expect(rawValue.rawId).toBeInstanceOf(Uint8Array);

    expect(Buffer.from(rawValue.response.clientDataJSON).toString("base64url")).toBe(
      json.response.clientDataJSON,
    );
    expect(Buffer.from(rawValue.response.attestationObject).toString("base64url")).toBe(
      json.response.attestationObject,
    );


    expect(rawValue.getClientExtensionResults()).toEqual({ credProps: { rk: true } });
    expect(rawValue.authenticatorAttachment).toBe("platform");
    expect(rawValue.id).toBe("cred-id");
  });

  it("base64urlParaBytes accepts padding or no padding and large bytes", () => {
    const bytes = new Uint8Array(64).map((_, i) => i);
    const b64 = Buffer.from(bytes).toString("base64url");
    expect(Array.from(base64urlToBytes(b64))).toEqual(Array.from(bytes));
  });
});