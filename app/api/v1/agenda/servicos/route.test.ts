import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { isModuleEnabled } from "@/lib/installation/modulos";
import { serviceRpc } from "@/lib/calendar/services/escrita";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(async () => ({ ok: true, organizationId: "org-1", actor: { type: "user", id: "u-1" }, idioma: "pt-BR", apiTokenId: null })),
  tokenWriteLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: vi.fn() }));
vi.mock("@/lib/calendar/services/escrita", () => ({ serviceRpc: vi.fn(async () => ({ id: "r-1" })) }));

function postRequest(input: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/v1/agenda/servicos", {
    method: "POST",
    body: JSON.stringify({ action: "resource", input: { name: "Mesa 1", capacity: 4, ...input } }),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/agenda/servicos — places follow the reservas_de_lugar module", () => {
  it("disabled: creating a place returns 404 and never reaches the database", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    const res = await POST(postRequest({ kind: "space", sector: "Salão" }));
    expect(res.status).toBe(404);
    expect(vi.mocked(isModuleEnabled).mock.calls[0]![1]).toBe("reservas_de_lugar");
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("enabled: the place reaches the database function with its type and area", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(true);
    const res = await POST(postRequest({ kind: "space", sector: "Salão" }));
    expect(res.status).toBe(200);
    expect(vi.mocked(serviceRpc).mock.calls[0]![2]).toBe("fn_calendar_service_resource");
    expect(vi.mocked(serviceRpc).mock.calls[0]![3]).toMatchObject({ p_config: { kind: "space", sector: "Salão" } });
  });

  it("regular resources do not depend on the module, whether enabled or disabled", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    expect((await POST(postRequest({}))).status).toBe(200);
    expect((await POST(postRequest({ kind: "resource" }))).status).toBe(200);
    expect(serviceRpc).toHaveBeenCalledTimes(2);
    expect(isModuleEnabled).not.toHaveBeenCalled();
  });
});
