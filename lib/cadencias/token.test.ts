import { afterEach, describe, expect, it, vi } from "vitest";

import { signCadenciaLink, verifyCadenciaLink } from "./token";

const payload = {
  enrollment_id: "00000000-0000-4000-8000-000000000001",
  organization_id: "00000000-0000-4000-8000-000000000002",
  cadence_id: "00000000-0000-4000-8000-000000000003",
  lead_id: "00000000-0000-4000-8000-000000000004", passo_id: "email-1",
};

const recipient = { destinatario_id: "00000000-0000-4000-8000-000000000009" };

afterEach(() => vi.unstubAllEnvs());
describe("cadence links are purpose-separated", () => {
  it("pixels cannot authorize unsubscribe and unsubscribe cannot authorize pixels", () => {
    vi.stubEnv("INTERNAL_SECRET", "segredo-sintetico-da-prova-cadencias");
    const opening = signCadenciaLink(payload, "abertura");
    const unsubscribe = signCadenciaLink(recipient, "descadastro");
    expect(verifyCadenciaLink(opening, "abertura")).toEqual(payload);
    expect(verifyCadenciaLink(unsubscribe, "descadastro")).toEqual(recipient);
    expect(verifyCadenciaLink(opening, "descadastro")).toBeNull();
    expect(verifyCadenciaLink(unsubscribe, "abertura")).toBeNull();
  });
  it("unsubscribe carries only the opaque recipient ID, never enrollment, organization or email", () => {
    vi.stubEnv("INTERNAL_SECRET", "segredo-sintetico-da-prova-cadencias");
    const body = JSON.parse(Buffer.from(signCadenciaLink(recipient, "descadastro").split(".")[0]!, "base64url").toString("utf8"));
    expect(body).toEqual({ ...recipient, finalidade: "descadastro" });
  });
  it("missing secret neither signs nor accepts a known fallback", () => {
    vi.stubEnv("INTERNAL_SECRET", "");
    expect(() => signCadenciaLink(recipient, "descadastro")).toThrow("cadencia_link_secret_missing");
    expect(verifyCadenciaLink("qualquer.assinatura", "descadastro")).toBeNull();
  });
});
