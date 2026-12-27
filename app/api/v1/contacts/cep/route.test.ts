import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createBrasilApiClient } from "@/lib/brasil-api/client";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/brasil-api/client", () => ({ createBrasilApiClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const lookupCep = vi.fn();

function req(cep?: string): NextRequest {
  const url = new URL("http://localhost/api/v1/contacts/cep");
  if (cep !== undefined) url.searchParams.set("cep", cep);
  return new NextRequest(url);
}

function sessionOk(): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "agent" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "agent" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createBrasilApiClient).mockReturnValue({ lookupCep } as never);
});

describe("authorization", () => {
  it("insufficient role forwards the denial and does not look up the postal code", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
        status: 403,
      }) as never,
    });

    const { GET } = await import("./route");
    const response = await GET(req("01310100"));

    expect(response.status).toBe(403);
    expect(lookupCep).not.toHaveBeenCalled();
  });

  it("the route requires agent — the SAME minimum role as creating and editing a contact", async () => {
    sessionOk();
    const { GET } = await import("./route");
    await GET(req("01310100"));

    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
  });
});

describe("malformed postal code", () => {
  it.each(["0131010", "013101000", "ABCDEFGH", ""])(
    "rejects %s with 422 without calling BrasilAPI",
    async (cep) => {
      sessionOk();
      const { GET } = await import("./route");
      const response = await GET(req(cep));

      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body.error.code).toBe("validation_failed");
      expect(lookupCep).not.toHaveBeenCalled();
    },
  );

  it("without the parameter, it is also 422, not 500", async () => {
    sessionOk();
    const { GET } = await import("./route");
    const response = await GET(req());

    expect(response.status).toBe(422);
    expect(lookupCep).not.toHaveBeenCalled();
  });
});

describe("BrasilAPI response", () => {
  it("200 with the normalized address, and the district comes from `neighborhood`", async () => {
    sessionOk();
    lookupCep.mockResolvedValue({
      ok: true,
      data: {
        cep: "01310-100",
        state: "SP",
        city: "São Paulo",
        neighborhood: "Bela Vista",
        street: "Avenida Paulista",
      },
      raw: {},
    });

    const { GET } = await import("./route");
    const response = await GET(req("01310-100"));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toEqual({
      cep: "01310-100",
      street: "Avenida Paulista",
      district: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    });
    // The postal code arrives masked and is normalized for the lookup.
    expect(lookupCep).toHaveBeenCalledWith("01310100");
  });

  it("dedicated 404: `cep_nao_encontrado` code, so the UI does not confuse it with a contact", async () => {
    sessionOk();
    lookupCep.mockResolvedValue({ ok: false, code: "not_found", message: "x", status: 404 });

    const { GET } = await import("./route");
    const response = await GET(req("99999999"));

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("cep_nao_encontrado");
  });

  it("an unavailable service returns 502 with the message to fill it in by hand", async () => {
    sessionOk();
    lookupCep.mockResolvedValue({ ok: false, code: "timeout", message: "x" });

    const { GET } = await import("./route");
    const response = await GET(req("01310100"));

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.error.code).toBe("upstream_unavailable");
    expect(body.error.message).toContain("Fill in the address by hand.");
  });
});
