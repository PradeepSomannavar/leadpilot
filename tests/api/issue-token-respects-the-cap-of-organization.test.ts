import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  role: vi.fn(),
  audit: vi.fn(),
  single: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ insert: () => ({ select: () => ({ single: deps.single }) }) }),
  }),
}));

import { POST } from "@/app/api/v1/settings/api-tokens/route";
import { ApiErrorCodes } from "@/lib/api/errors";
import { NextRequest } from "next/server";


const MESSAGE_OF_DATABASE =
  "Teto de tokens ativos por organização atingido: 50 de 50. Revogue um token que não esteja mais em uso " +
  "(Configurações → Tokens de API → Revogar) para liberar espaço — tokens revogados ou expirados não contam " +
  "— e tente criar outro.";

const request = () =>
  new NextRequest("http://localhost/api/v1/settings/api-tokens", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "integracao", scopes: ["mcp:read"] }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "human", idioma: "pt-BR" },
    org: { orgId: "org-teto" },
  });
});

it("at the limit, token issuance returns 409 with the database message verbatim", async () => {
  deps.single.mockResolvedValue({ data: null, error: { code: "PT409", message: MESSAGE_OF_DATABASE } });

  const res = await POST(request());
  expect(res.status).toBe(409);

  const bodyLocal = (await res.json()) as { error: { code: string; message: string } };
  expect(bodyLocal.error.code).toBe("api_token_teto_atingido");
  expect(bodyLocal.error.message).toBe(MESSAGE_OF_DATABASE);

  expect(bodyLocal.error.message).toContain("Teto de tokens ativos por organização atingido");
  expect(bodyLocal.error.message).toContain("50 de 50");
  expect(bodyLocal.error.message).toContain("Revogue um token");


  expect(deps.audit).not.toHaveBeenCalled();
});

it("the limit code is a declared wire contract, not a loose call-site string", () => {
  expect(ApiErrorCodes.api_token_teto_atingido).toBe("api_token_teto_atingido");
});

it("errors unrelated to the limit remain internal_error 500", async () => {
  deps.single.mockResolvedValue({ data: null, error: { code: "XX000", message: "qualquer quebra" } });

  const res = await POST(request());
  expect(res.status).toBe(500);

  const bodyLocal2 = (await res.json()) as { error: { code: string; message: string } };
  expect(bodyLocal2.error.code).toBe("internal_error");
  expect(bodyLocal2.error.code).not.toBe("api_token_teto_atingido");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("below the limit, issuance returns the token only once, with audit", async () => {
  deps.single.mockResolvedValue({
    data: { id: "tok-1", name: "integracao", prefix: "dsk_abcd1234" },
    error: null,
  });

  const res = await POST(request());
  expect(res.status).toBe(201);

  const bodyLocal3 = (await res.json()) as { data: { plaintext: string; _warning: string } };
  expect(bodyLocal3.data.plaintext).toMatch(/^dsk_[0-9a-f]{8}_/);
  expect(deps.audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "token.created", organizationId: "org-teto" }),
  );
});
