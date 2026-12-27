import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";

const database = vi.hoisted(() => ({ credenciais: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const data = table === "ai_provider_credentials" ? database.credenciais : [];
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
          Promise.resolve({ data: data, error: null }).then(ok, error),
      };
      for (const m of ["select", "eq", "is", "not", "order", "limit"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import { GET } from "@/app/api/v1/ai/providers/route";

function row(provider: string) {
  return { id: `cred-${provider}`, provider, label: provider, api_key_last4: "c0de", validated_at: "2026-09-23T12:00:00Z", is_active: true };
}

async function credentialsPanel(): Promise<string[]> {
  const response = await GET();
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: { credenciais: Array<{ provider: string }> } };
  return body.data.credenciais.map((c) => c.provider);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "actor", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
});

describe("GET /api/v1/ai/providers — credentials", () => {
  it("just Jev's key: the list is empty, and the 'no key' warning still stands", async () => {
    database.credenciais = [row("typesafe")];
    expect(await credentialsPanel()).toEqual([]);
  });

  it("key of whoever talks passes; Jev's is left out", async () => {

    database.credenciais = [row("typesafe"), row("anthropic"), row("openai")];
    expect(await credentialsPanel()).toEqual(["anthropic", "openai"]);
  });
});
