import { describe, expect, it } from "vitest";
import { credentialStatus, JANELA_DE_VALIDACAO_MS, type CredentialRow } from "./useCredentials";

const base: CredentialRow = {
  id: "c1", organization_id: "o1", provider: "anthropic", label: "x",
  api_key_last4: "abcd", validated_at: null, validation_error: null,
  models_available: null, is_active: true, created_by: null,
  created_at: "2026-09-02T12:00:00Z", updated_at: "2026-09-02T12:00:00Z",
};
const createdAt = Date.parse(base.created_at);

describe("credentialStatus", () => {
  it("newly created without a result is 'validating'", () => {
    expect(credentialStatus(base, createdAt + 10_000)).toBe("validating");
  });

  it("after the window expires without a result it is 'unvalidated'", () => {
    expect(credentialStatus(base, createdAt + JANELA_DE_VALIDACAO_MS + 1)).toBe("unvalidated");
  });

  it("a stored error takes precedence over the window", () => {
    expect(credentialStatus({ ...base, validation_error: "auth_failed_401" }, createdAt)).toBe("invalid");
  });

  it("validated stays validated", () => {
    expect(credentialStatus({ ...base, validated_at: base.created_at }, createdAt + 1e9)).toBe("validated");
  });

  it("inactive takes precedence over everything", () => {
    expect(credentialStatus({ ...base, is_active: false, validated_at: base.created_at }, createdAt)).toBe("inactive");
  });
});
