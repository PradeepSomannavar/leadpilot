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

type Linha = { level: string; msg: string; requestId?: string };

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  // A cadeia que a rota usa no caminho sem busca: from().select().eq().neq().order().limit()
  const cadeia: Record<string, unknown> = {};
  for (const passo of ["select", "eq", "neq", "order"]) {
    cadeia[passo] = () => cadeia;
  }
  cadeia.limit = async () => ({ data: null, error: { message: "conexão caiu" } });
  h.banco = { from: () => cadeia };
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe("contact-tags: rota que já loga não ganha segunda linha", () => {
  it("⭐ 500 loga o MESMO id do header, uma vez, na linha da rota", async () => {
    const res = await GET(new NextRequest("http://localhost/api/v1/contact-tags"));
    const id = res.headers.get("X-Request-Id");

    expect(res.status).toBe(500);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const linhas = errorSpy.mock.calls
      .map((c: unknown[]) => JSON.parse(String(c[0])) as Linha)
      .filter((l: Linha) => l.requestId === id);

    expect(linhas).toHaveLength(1);
    expect(linhas[0]?.msg).toBe("contact-tags: leitura das tags do contato falhou");
    expect(linhas[0]?.level).toBe("error");
  });
});
