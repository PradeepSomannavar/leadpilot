import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";

const database = vi.hoisted(() => ({
  gravacoes: [] as Array<{ tabela: string; payload: unknown }>,
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/credentials/login-codex", () => ({
  readCodexLoginRenewingIfDue: vi.fn(async () => ({ access_token: "at" })),
}));

function chain(table: string, data: unknown, single: unknown) {
  const chain: Record<string, unknown> = {
    maybeSingle: async () => ({ data: single, error: null }),
    upsert: (payload: unknown) => {
      database.gravacoes.push({ tabela: table, payload });
      return chain;
    },
    update: (payload: unknown) => {
      database.gravacoes.push({ tabela: table, payload });
      return chain;
    },
    then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
      Promise.resolve({ data: data, error: null }).then(ok, error),
  };
  for (const m of ["select", "eq", "in", "is", "not", "order", "limit"]) chain[m] = () => chain;
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "platform_config") {
        return chain(table, [{ key: "MODULE_CODEX_LOGIN", value: "enabled" }], null);
      }
      if (table === "installed_modules" || table === "modulos_instalados") return chain(table, [], null);
      // The subscription credential (the `models_available` mirror is rewritten into it).
      if (table === "ai_provider_credentials") return chain(table, [], null);
      return chain(table, [], { settings: {} });
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      // The GLOBAL catalog has no subscription row — that's the real state.
      if (table === "ai_models") return chain(table, [], null);
      if (table === "ai_purpose_bindings") {
        return chain(table, [], {
          id: "33333333-3333-4333-8333-333333333333",
          purpose: "stage_classifier",
          provider: "openai-assinatura",
          model_id: "gpt-da-conta",
        });
      }
      return chain(table, [], null);
    },
  }),
}));

import { PATCH, PUT } from "@/app/api/v1/ai/providers/route";

const UNKNOWN_WARNING = /We couldn't check what "gpt-da-conta" can do — it isn't in the catalog|the openai-assinatura catalog hasn't been synced on this installation yet, so "gpt-da-conta" couldn't be checked/i;

function request(method: "PUT" | "PATCH", body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/providers", {
    method: method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const put = () =>
  PUT(request("PUT", { purpose: "stage_classifier", provider: "openai-assinatura", model_id: "gpt-da-conta" }));
const patch = () =>
  PATCH(request("PATCH", { provider: "openai-assinatura", default_model: "gpt-da-conta" }));

function accountCatalog(response: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(response));
}

beforeEach(() => {
  vi.clearAllMocks();
  database.gravacoes = [];
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" },
    org: { orgId: "22222222-2222-4222-8222-222222222222", role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the model is in the account's list", () => {
  beforeEach(() => {
    accountCatalog(async () =>
      Response.json({ models: [{ slug: "gpt-da-conta", visibility: "list" }] }),
    );
  });

  it("PUT writes WITHOUT the unknown-model warning", async () => {
    const res = await put();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { avisos: string[] } };
    expect(body.data.avisos.join(" ")).not.toMatch(UNKNOWN_WARNING);
  });

  it("PATCH writes WITHOUT the unknown-model warning", async () => {
    const res = await patch();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { avisos: string[] } };
    expect(body.data.avisos.join(" ")).not.toMatch(UNKNOWN_WARNING);
  });
});

describe("the account list query fails (403)", () => {
  beforeEach(() => {
    accountCatalog(async () => Response.json({ error: { message: "Missing scopes" } }, { status: 403 }));
  });

  it("PUT doesn't become a 500: it writes, with the warning that it couldn't verify", async () => {
    const res = await put();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { avisos: string[] } };
    expect(body.data.avisos.join(" ")).toMatch(UNKNOWN_WARNING);
    expect(database.gravacoes.map((g) => g.tabela)).toContain("ai_purpose_bindings");
  });

  it("PATCH doesn't become a 500: it writes, with the warning that it couldn't verify", async () => {
    const res = await patch();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { avisos: string[] } };
    expect(body.data.avisos.join(" ")).toMatch(UNKNOWN_WARNING);
    expect(database.gravacoes.map((g) => g.tabela)).toContain("organizations");
  });
});
