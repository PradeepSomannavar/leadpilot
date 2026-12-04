import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { POST } from "@/app/api/v1/ai/credentials/route";
import { guardarCredencial } from "@/lib/ai/credenciais/guardar";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/ai/credenciais/guardar", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  guardarCredencial: vi.fn(async () => ({ ok: true, id: "cred-jev", last4: "c0de" })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: async () => ({ data: { id: "cred-jev", provider: "typesafe" }, error: null }),
    };
    return { from: () => chain };
  },
}));

const ORG = "11111111-1111-4111-8111-111111111111";

function postar(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/v1/ai/credentials", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "admin", name: "Org" },
    user: { id: "actor", idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
});

describe("POST /api/v1/ai/credentials", () => {
  it("accepts provider=typesafe and keeps it as usual (encrypt, audit, validate)", async () => {
    const response = await postar({ provider: "typesafe", label: "Jev", api_key: "apikey_de_teste_123456" });
    expect(response.status).toBe(201);
    expect(guardarCredencial).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "typesafe", orgId: ORG, apiKey: "apikey_de_teste_123456" }),
    );
  });

  it("the ChatGPT signature pasted responds 422 pointing to the login, not 500", async () => {
    vi.mocked(guardarCredencial).mockResolvedValueOnce({ ok: false, motivo: "assinatura_so_pelo_login" });
    const response = await postar({ provider: "openai-assinatura", label: "X", api_key: "texto-colado-123" });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/it connects through the login button in AI › Credentials\./);
  });

  it("provider that no one declared remains refused (the turnstile did not become a sieve)", async () => {
    const response = await postar({ provider: "foobar", label: "X", api_key: "chave-qualquer-123" });
    expect(response.status).toBe(422);
    expect(guardarCredencial).not.toHaveBeenCalled();
  });
});
