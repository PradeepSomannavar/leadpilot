import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) as never }));
vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveZernioCreds: async () => ({
    accountId: "acc_1",
    apiKey: "chave",
    baseUrl: "https://z.example",
    source: "session" as const,
  }),
}));

import { zernioAdapter } from "@/lib/channels/adapters/zernio";

describe("o 131056 tem código próprio", () => {
  it("o adapter declara `throttled` — é o contrato que o handler consulta", () => {
    expect(zernioAdapter.codes.throttled).toBe("zernio_throttled");
  });

  it("o envio que o provedor freou lança com o código de throttle, não o genérico", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => ({
      ok: false,
      status: 429,
      json: async () => ({ success: false, code: 131056, error: "pace to 10/min" }),
    })) as unknown as typeof fetch;
    try {
      await expect(
        zernioAdapter.send({
          organizationId: "org-1",
          sessionRef: "acc_1",
          to: "5511900000001",
          providerConversationId: "conv_1",
          kind: "text",
          body: "olá",
        }),
      ).rejects.toThrow(/^zernio_throttled/);
    } finally {
      globalThis.fetch = original;
    }
  });
});
