import { afterEach, describe, expect, it, vi } from "vitest";

import { goToMfaChallenge } from "@/lib/auth/ir-ao-desafio-de-mfa";

import { requestExtensionApi } from "./api-client";

vi.mock("@/lib/auth/ir-ao-desafio-de-mfa", () => ({ goToMfaChallenge: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(goToMfaChallenge).mockReset();
});

const response = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { code, message: "x" } }), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("Rejection for a missing code", () => {
  it("403 mfa_required leads to the code challenge and returns the rejection", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(403, "mfa_required")));

    const result = await requestExtensionApi("/api/v1/extensions/install", { method: "POST" });

    expect(goToMfaChallenge).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, status: 403, error: { code: "mfa_required" } });
  });

  it("CONTROL: 403 forbidden does not lead to the challenge", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(403, "forbidden")));

    await requestExtensionApi("/api/v1/extensions/install", { method: "POST" });

    expect(goToMfaChallenge).not.toHaveBeenCalled();
  });
});

describe("requestExtensionApi", () => {
  it("Marks a malformed mutation response as uncertain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("indisponível", { status: 502 })),
    );

    const result = await requestExtensionApi("/api/v1/extensions/install", { method: "POST" });

    expect(result).toMatchObject({ ok: false, status: 502, uncertain: true });
  });

  it("Retains the receipt when a mutation receives a structured 5xx error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: "upstream_unavailable",
              message: "Não foi possível confirmar o resultado.",
            },
          }),
          { status: 503, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const result = await requestExtensionApi("/api/v1/extensions/install", { method: "POST" });

    expect(result).toMatchObject({ ok: false, status: 503, uncertain: true });
  });

  it("Treats a structured 4xx rejection as a definitive result", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: "validation_failed", message: "Confira os dados do pedido." },
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const result = await requestExtensionApi("/api/v1/extensions/catalogs", { method: "POST" });

    expect(result).toMatchObject({ ok: false, status: 422, uncertain: false });
  });
});
