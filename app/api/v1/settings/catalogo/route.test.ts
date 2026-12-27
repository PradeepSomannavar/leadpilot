import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";

let storedValue: Record<string, unknown> | null = null;
let casFilter: string | null = null;

function database({ settings, erroNaLeitura: settingsReadError = false, outroGravou: anotherWriterSaved = false }: {
  settings: Record<string, unknown> | null;
  erroNaLeitura?: boolean;
  outroGravou?: boolean;
}) {
  const writeResult = {
    eq: () => writeResult,
    is: () => writeResult,
    filter: (_client: string, _organization: string, value: string) => {
      casFilter = value;
      return writeResult;
    },
    select: () => writeResult,
    maybeSingle: async () => {
      if (anotherWriterSaved) storedValue = null;
      return { data: anotherWriterSaved ? null : { id: ORG_ID }, error: null };
    },
  };
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            settingsReadError
              ? { data: null, error: { message: "fora do ar" } }
              : { data: { settings }, error: null },
        }),
      }),
      update: (row: { settings: Record<string, unknown> }) => {
        storedValue = row.settings;
        return writeResult;
      },
    }),
  };
}

async function patch(requestBody: unknown): Promise<Response> {
  const { PATCH } = await import("./route");
  return PATCH(
    new NextRequest("http://localhost/api/v1/settings/catalogo", {
      method: "PATCH",
      body: JSON.stringify(requestBody),
      headers: { "content-type": "application/json" },
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  storedValue = null;
  casFilter = null;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);
});

describe("PATCH /api/v1/settings/catalogo", () => {
  it("enables the setting without touching the rest of the configuration and audits it", async () => {
    const settings = { proposals: { enabled: true }, catalogo: { outra: 1 } };
    vi.mocked(createAdminClient).mockReturnValue(database({ settings }) as never);

    const r = await patch({ apresentacao: true });

    expect(r.status).toBe(200);
    expect(storedValue).toEqual({ proposals: { enabled: true }, catalogo: { outra: 1, apresentacao: true } });
    expect(casFilter).toBe(JSON.stringify(settings));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogo.apresentacao_changed", organizationId: ORG_ID }),
    );
  });

  it("disables the setting without deleting the rest of the block", async () => {
    const settings = { catalogo: { outra: 1, apresentacao: true } };
    vi.mocked(createAdminClient).mockReturnValue(database({ settings }) as never);

    expect((await patch({ apresentacao: false })).status).toBe(200);
    expect(storedValue).toEqual({ catalogo: { outra: 1, apresentacao: false } });
  });

  it("the Capacity setting writes only its own value and audits with its own action (#3472)", async () => {
    const settings = { catalogo: { apresentacao: true } };
    vi.mocked(createAdminClient).mockReturnValue(database({ settings }) as never);

    expect((await patch({ capacidade: true })).status).toBe(200);
    expect(storedValue).toEqual({ catalogo: { apresentacao: true, capacidade: true } });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "catalogo.capacidade_changed", metadata: { capacidade: true } }),
    );
  });

  it("writes and audits both settings when they share a request body", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ settings: null }) as never);

    expect((await patch({ apresentacao: false, capacidade: true })).status).toBe(200);
    expect(storedValue).toEqual({ catalogo: { apresentacao: false, capacidade: true } });
    expect(vi.mocked(audit).mock.calls.map(([e]) => e.action).sort()).toEqual([
      "catalogo.apresentacao_changed",
      "catalogo.capacidade_changed",
    ]);
  });

  it("a body with neither setting gets 422 rather than an empty save", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ settings: {} }) as never);
    expect((await patch({})).status).toBe(422);
    expect(storedValue).toBeNull();
  });

  it("a concurrent write returns 409 without auditing", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ settings: {}, outroGravou: true }) as never);
    expect((await patch({ apresentacao: true })).status).toBe(409);
    expect(audit).not.toHaveBeenCalled();
  });

  it("does not write after a read fails: empty settings would erase the configuration", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ settings: null, erroNaLeitura: true }) as never);
    expect((await patch({ apresentacao: true })).status).toBe(500);
    expect(storedValue).toBeNull();
  });

  it("rejects non-boolean values", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ settings: {} }) as never);
    expect((await patch({ apresentacao: "true" })).status).toBe(422);
    expect((await patch({ capacidade: "true" })).status).toBe(422);
    expect(storedValue).toBeNull();
  });

  it("the setting requires admin, the same role as its page", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    expect((await patch({ apresentacao: true })).status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.anything());
  });
});
