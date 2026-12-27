import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";

const database = vi.hoisted(() => ({
  /** `enabled` / `disabled` / `error` — the state of `platform_config` as seen by the admin. */
  modulo: "disabled" as "enabled" | "disabled" | "error",
  credenciais: [] as Array<Record<string, unknown>>,
  gravacoes: [] as Array<{ tabela: string; payload: unknown }>,
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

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
        if (database.modulo === "error") throw new Error("banco fora do ar");
        return chain(table, [{ key: "MODULE_CODEX_LOGIN", value: database.modulo }], null);
      }
      if (table === "installed_modules") return chain(table, [], null);
      // `organizations` — the default's PATCH.
      return chain(table, [], { settings: {} });
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table === "ai_provider_credentials") return chain(table, database.credenciais, null);
      if (table === "ai_models") {
        return chain(table, [], { model_id: "gpt-5.5", supports_tools: true, supports_vision: false });
      }
      if (table === "ai_purpose_bindings") {
        return chain(table, [], {
          id: "33333333-3333-4333-8333-333333333333",
          purpose: "stage_classifier",
          provider: "openai-assinatura",
          model_id: "gpt-5.5",
        });
      }
      return chain(table, [], null);
    },
  }),
}));

import { GET, PATCH, PUT } from "@/app/api/v1/ai/providers/route";

const SUBSCRIPTION = "openai-assinatura";

function request(method: "PUT" | "PATCH", body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/providers", {
    method: method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function panel() {
  const res = await GET();
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    data: { provedores: Array<{ id: string }>; credenciais: Array<{ provider: string }> };
  };
  return {
    provedores: body.data.provedores.map((p) => p.id),
    credenciais: body.data.credenciais.map((c) => c.provider),
  };
}

const putSubscription = () =>
  PUT(request("PUT", { purpose: "stage_classifier", provider: SUBSCRIPTION, model_id: "gpt-5.5" }));
const patchSubscription = () =>
  PATCH(request("PATCH", { provider: SUBSCRIPTION, default_model: "gpt-5.5" }));

beforeEach(() => {
  vi.clearAllMocks();
  database.gravacoes = [];
  database.credenciais = [
    { id: "c1", provider: "anthropic", label: "a", api_key_last4: "c0de", validated_at: "2026-10-01T00:00:00Z", is_active: true },
    { id: "c2", provider: SUBSCRIPTION, label: "login", api_key_last4: "c0de", validated_at: "2026-10-01T00:00:00Z", is_active: true },
  ];
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" },
    org: { orgId: "22222222-2222-4222-8222-222222222222", role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
});

describe.each(["disabled", "error"] as const)("login_codex module %s", (state) => {
  beforeEach(() => {
    database.modulo = state;
  });

  it("GET doesn't offer the subscription or show the login row", async () => {
    const { provedores: providers, credenciais: credentials } = await panel();
    expect(providers).not.toContain(SUBSCRIPTION);
    // The others remain: the filter removes only the subscription.
    expect(providers).toContain("anthropic");
    expect(providers).toContain("openai");
    expect(credentials).toEqual(["anthropic"]);
  });

  it("PUT with the subscription responds 422 and doesn't write", async () => {
    const res = await putSubscription();
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("provedor_desligado");
    expect(body.error.message).toMatch(/ChatGPT subscription/i);
    expect(database.gravacoes).toEqual([]);
  });

  it("PATCH of the default with the subscription responds 422 and doesn't write", async () => {
    const res = await patchSubscription();
    expect(res.status).toBe(422);
    expect(database.gravacoes).toEqual([]);
  });
});

describe("login_codex module on — same as before", () => {
  beforeEach(() => {
    database.modulo = "enabled";
  });

  it("GET offers the subscription and shows the login row", async () => {
    const { provedores: providers, credenciais: credentials } = await panel();
    expect(providers).toContain(SUBSCRIPTION);
    expect(credentials).toEqual(["anthropic", SUBSCRIPTION]);
  });

  it("PUT with the subscription writes", async () => {
    const res = await putSubscription();
    expect(res.status).toBe(200);
    expect(database.gravacoes.map((g) => g.tabela)).toEqual(["ai_purpose_bindings"]);
  });

  it("PATCH of the default with the subscription writes", async () => {
    const res = await patchSubscription();
    expect(res.status).toBe(200);
    expect(database.gravacoes.map((g) => g.tabela)).toEqual(["organizations"]);
  });
});
