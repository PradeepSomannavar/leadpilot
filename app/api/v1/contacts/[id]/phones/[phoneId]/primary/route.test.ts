import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const EXTRA = "55555555-5555-4555-8555-555555555555";

function fakeSupabase(response: { error?: { code?: string; message: string } | null }) {
  const calls: Array<{ nome: string; args: unknown }> = [];
  const client = {
    rpc: (functionName: string, args: unknown) => {
      calls.push({ nome: functionName, args });
      return Promise.resolve({ data: null, error: response.error ?? null });
    },
  };
  return { cliente: client, chamadas: calls };
}

function req() {
  return new NextRequest("http://localhost/x", { method: "POST" });
}

const context = { params: Promise.resolve({ id: CONTACT, phoneId: EXTRA }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
});

describe("POST /api/v1/contacts/[id]/phones/[phoneId]/primary", () => {
  it("calls fn_tornar_telefone_principal with organization, record, and extra, and audits the change", async () => {
    const { cliente: client, chamadas: calls } = fakeSupabase({ error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { POST } = await import("./route");

    const response = await POST(req(), context);

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      {
        nome: "fn_tornar_telefone_principal",
        args: { p_org: ORG, p_contato: CONTACT, p_extra: EXTRA },
      },
    ]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.primary_phone_changed", resourceId: CONTACT }),
    );
  });

  it("P0002 from the function (extra number does not belong to this record) → 404, without audit", async () => {
    const { cliente: client } = fakeSupabase({
      error: { code: "P0002", message: "telefone_extra_indisponivel" },
    });
    vi.mocked(createClient).mockResolvedValue(client as never);
    const { POST } = await import("./route");

    const response = await POST(req(), context);

    expect(response.status).toBe(404);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});
