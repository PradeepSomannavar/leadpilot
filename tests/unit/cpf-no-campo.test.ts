import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/legal/country-profile", async () => {
  const actual = await vi.importActual<typeof import("@/lib/legal/country-profile")>(
    "@/lib/legal/country-profile",
  );


  return { ...actual, organizationProfile: vi.fn(async () => actual.countryProfile("BR")) };
});
vi.mock("@/app/api/v1/contacts/_handler", () => ({
  listContactsHandler: vi.fn(),
  createContactHandler: vi.fn(async () => ({ contact: { id: "contato-teste" }, action: "created" })),
}));

import { requireRole } from "@/lib/auth/require-role";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function sessionOfAgent(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: USER_ID,
      email: "agente@example.test",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en" as const,
      organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "agent" }],
    },
    org: { orgId: ORG_ID, name: "Org", role: "agent" },
  });
}

async function postar(bodyLocal: Record<string, unknown>) {
  const { POST } = await import("@/app/api/v1/contacts/route");
  const req = new NextRequest("http://localhost/api/v1/contacts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bodyLocal),
  });
  const response = await POST(req);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionOfAgent();
});

describe("POST /api/v1/contacts — the CPF that the screen misses", () => {
  it("wrong check digit → 422 with error in the cpf FIELD, without saving", async () => {
    const { status, body } = await postar({ name: "Ana", cpf: "123.456.789-00" });

    expect(status).toBe(422);
    const error = body.error as { code: string; details: { fieldErrors: Record<string, string[]> } };
    expect(error.code).toBe("validation_error");
    expect(error.details.fieldErrors.cpf).toContain("invalid CPF");
    expect(createContactHandler).not.toHaveBeenCalled();
  });

  it("eleven repeating digits → 422 (mod-11 does not accept 111,111,111-11)", async () => {
    const { status, body } = await postar({ name: "Ana", cpf: "11111111111" });

    expect(status).toBe(422);
    const error = body.error as { details: { fieldErrors: Record<string, string[]> } };
    expect(error.details.fieldErrors.cpf).toContain("invalid CPF");
    expect(createContactHandler).not.toHaveBeenCalled();
  });

  it("valid WITH mask → 201, and the server receives the document as it came", async () => {
    const { status } = await postar({ name: "Ana", cpf: "529.982.247-25" });

    expect(status).toBe(201);
    expect(vi.mocked(createContactHandler).mock.calls[0]?.[2]).toMatchObject({
      cpf: "529.982.247-25",
    });
  });

  it("valid WITHOUT mask → 201, same verdict as mask", async () => {
    const { status } = await postar({ name: "Ana", cpf: "52998224725" });

    expect(status).toBe(201);
  });

  it("absent remains optional → 201", async () => {
    const { status } = await postar({ name: "Ana" });

    expect(status).toBe(201);
  });
});
