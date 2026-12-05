import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { mensagemDeBloqueioPorVinculo } from "@/hooks/contacts/useDeleteContact";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/app/api/v1/contacts/_handler", () => ({
  deleteContactHandler: vi.fn(async () => {
    throw new ApiError(
      409,
      "state_conflict",
      { vinculos: ["2 compromisso(s) na agenda"], por_tabela: { calendar_appointments: 2 } },
      "req-1925",
      "Couldn't delete: the contact still has linked records.",
    );
  }),
  getContactHandler: vi.fn(),
  patchContactHandler: vi.fn(),
}));

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const CONTACT = "c05e7a00-0000-4000-8000-0000000000c1";

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: "c05e7a00-0000-4000-8000-0000000000a1",
      email: "ana@clinica.com.br",
      full_name: "Ana",
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en" as const,
      organizations: [{ organization_id: ORG, organization_name: "Clínica", role: "agent" }],
    },
    org: { orgId: ORG, name: "Clínica", role: "agent" },
  } as never);
});

describe("DELETE /api/v1/contacts/[id] — 409 per link", () => {
  it("returns error.details with the links and count per table", async () => {
    const { DELETE } = await import("@/app/api/v1/contacts/[id]/route");
    const response = await DELETE(
      new NextRequest(`https://crm.exemplo/api/v1/contacts/${CONTACT}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: CONTACT }) },
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.details).toEqual({
      vinculos: ["2 compromisso(s) na agenda"],
      por_tabela: { calendar_appointments: 2 },
    });
  });
});

describe("mensagemDeBloqueioPorVinculo", () => {
  const pt = (s: string) => translate(s, "en");

  it("single with 1 appointment", () => {
    expect(mensagemDeBloqueioPorVinculo({ por_tabela: { calendar_appointments: 1 } }, pt)).toBe(
      "This contact has 1 appointment in the Calendar. Cancel or delete the appointment before deleting the contact.",
    );
  });

  it("plural with the number", () => {
    expect(mensagemDeBloqueioPorVinculo({ por_tabela: { calendar_appointments: 3 } }, pt)).toBe(
      "This contact has 3 appointments in the Calendar. Cancel or delete the appointments before deleting the contact.",
    );
  });

  it("without Agenda count returns null (screen drops to generic text)", () => {
    expect(mensagemDeBloqueioPorVinculo(undefined, pt)).toBeNull();
    expect(mensagemDeBloqueioPorVinculo({ vinculos: ["1 x"] }, pt)).toBeNull();
    expect(mensagemDeBloqueioPorVinculo({ por_tabela: { outra_tabela: 2 } }, pt)).toBeNull();
  });
});
