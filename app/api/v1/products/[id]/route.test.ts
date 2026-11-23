import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

let written: Record<string, unknown> | null = null;

function supabaseWith(capabilityEnabled: boolean) {
  const query = {
    select: () => query,
    eq: () => query,
    in: async () => ({ data: [], error: null }),
    limit: async () => ({ data: [], error: null }),
    update: (row: Record<string, unknown>) => {
      written = row;
      return query;
    },
    maybeSingle: async () =>
      written
        ? { data: { id: ID, ...written }, error: null }
        : { data: { settings: { catalogo: { capacidade: capabilityEnabled } } }, error: null },
  };
  return { from: () => query };
}

async function patch(body: unknown): Promise<Response> {
  const { PATCH } = await import("./route");
  return PATCH(
    new NextRequest(`http://localhost/api/v1/products/${ID}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: ID }) },
  );
}

beforeEach(() => {
  written = null;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG_ID },
  } as never);
});

describe("PATCH /api/v1/products/:id — changes only the supplied fields", () => {
  it("changing only the price neither resets stock nor reactivates the product", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith(false) as never);
    expect((await patch({ preco_cents: 100 })).status).toBe(200);
    expect(written).toEqual({ preco_cents: 100 });
  });
});

describe("PATCH /api/v1/products/:id — the capability follows the organization setting", () => {
  it("when disabled, returns 422 and does not write", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith(false) as never);
    expect((await patch({ capacidade: "256GB" })).status).toBe(422);
    expect(written).toBeNull();
  });

  it("when disabled, other product fields remain editable", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith(false) as never);
    expect((await patch({ preco_cents: 100 })).status).toBe(200);
  });

  it("when enabled, writes the changes", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith(true) as never);
    expect((await patch({ capacidade: "256GB" })).status).toBe(200);
    expect(written).toEqual({ capacidade: "256GB" });
  });
});
