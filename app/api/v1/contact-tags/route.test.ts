import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  banco: {} as Record<string, unknown>,
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "u-1" }, org: { orgId: "org-3971" } }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => h.banco }));

import { GET } from "./route";

type Row = { level: string; msg: string; requestId?: string };

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  // Query chain used without a search: from().select().eq().neq().order().limit()
  const chain: Record<string, unknown> = {};
  for (const step of ["select", "eq", "neq", "order"]) {
    chain[step] = () => chain;
  }
  chain.limit = async () => ({ data: null, error: { message: "conexão caiu" } });
  h.banco = { from: () => chain };
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe("contact-tags: a route that already logs does not add a duplicate entry", () => {
  it("⭐ a 500 logs the SAME ID as the header, once, in the route entry", async () => {
    const res = await GET(new NextRequest("http://localhost/api/v1/contact-tags"));
    const id = res.headers.get("X-Request-Id");

    expect(res.status).toBe(500);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const rows = errorSpy.mock.calls
      .map((c: unknown[]) => JSON.parse(String(c[0])) as Row)
      .filter((l: Row) => l.requestId === id);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.msg).toBe("contact-tags: leitura das tags do contato falhou");
    expect(rows[0]?.level).toBe("error");
  });
});
