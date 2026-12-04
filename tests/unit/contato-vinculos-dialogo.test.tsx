import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContactsTable } from "@/components/contacts/ContactsTable";
import type { Contact } from "@/lib/types/contacts";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

const getMock = vi.fn();
const deleteMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    delete: (...a: unknown[]) => deleteMock(...a),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-1", name: "Clínica", role: "admin", cliente_pela_agenda: false }),
  useAuth: () => ({ user: { id: "u-1", is_platform_admin: false }, activeOrg: null }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn(), apiActiveOrganization: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const ORG_ALHEIA = "c05e7a00-0000-4000-8000-000000000002";
const CONTACT = "c05e7a00-0000-4000-8000-0000000000c1";

const CONTACT_ROW = {
  id: CONTACT,
  organization_id: ORG,
  name: "Joana Prado",
  display_name: "Joana",
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  is_personal: false,
  blocked_reason: null,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: [],
  source: "whatsapp",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-01-01T10:00:00.000Z",
  updated_at: "2026-01-01T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;


const state = vi.hoisted(() => ({
  contatoVisivel: true,
  agenda: [] as Array<Record<string, string>>,
}));

function supabaseFalse() {
  const chainOfCount = () => {
    const filters: Array<[string, unknown]> = [];
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    };
    chain.then = (resolve: (v: unknown) => unknown) => {
      const count = state.agenda.filter((row) =>
        filters.every(([column, value]) => row[column] === value),
      ).length;
      return Promise.resolve({ count: count, error: null }).then(resolve);
    };
    return chain;
  };
  const chainOfContact = () => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = async () => ({
      data: state.contatoVisivel ? { id: CONTACT, organization_id: ORG } : null,
      error: null,
    });
    return chain;
  };
  return {
    from: (table: string) =>
      table === "contacts" ? chainOfContact() : chainOfCount(),
  };
}

beforeEach(() => {
  state.contatoVisivel = true;
  state.agenda = [];
  getMock.mockReset();
  deleteMock.mockReset();
  deleteMock.mockResolvedValue(undefined);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: "c05e7a00-0000-4000-8000-0000000000a1",
      email: "ana@clinica.com.br",
      full_name: "Ana",
      avatar_url: null,
      is_platform_admin: false,
      idioma: "pt-BR" as const,
      organizations: [{ organization_id: ORG, organization_name: "Clínica", role: "agent" }],
    },
    org: { orgId: ORG, name: "Clínica", role: "agent" },
  } as never);
  vi.mocked(createClient).mockResolvedValue(supabaseFalse() as never);
});

async function queryRoute() {
  const { GET } = await import("@/app/api/v1/contacts/[id]/vinculos/route");
  const response = await GET(
    new NextRequest(`https://crm.exemplo/api/v1/contacts/${CONTACT}/vinculos`),
    { params: Promise.resolve({ id: CONTACT }) },
  );
  return { status: response.status, body: (await response.json()) as Record<string, never> };
}

describe("GET /api/v1/contacts/[id]/vinculos — the pre-check", () => {
  it("counts the commitment of the organization itself and names the link", async () => {
    state.agenda = [{ contact_id: CONTACT, organization_id: ORG }];

    const { status, body } = await queryRoute();

    expect(status).toBe(200);
    expect((body as unknown as { data: unknown }).data).toEqual({
      vinculos: ["1 appointment(s) on the calendar"],
      por_tabela: { calendar_appointments: 1 },
    });
  });

  it("commitment from another organization does not appear", async () => {
    state.agenda = [{ contact_id: CONTACT, organization_id: ORG_ALHEIA }];

    const { status, body } = await queryRoute();

    expect(status).toBe(200);
    expect((body as unknown as { data: unknown }).data).toEqual({
      vinculos: [],
      por_tabela: {},
    });
  });

  it("form that the organization does not see responds 404, without saying anything", async () => {
    state.contatoVisivel = false;
    state.agenda = [{ contact_id: CONTACT, organization_id: ORG }];

    const { status } = await queryRoute();

    expect(status).toBe(404);
  });
});

function withQuery(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

function buildTable() {
  return render(
    withQuery(
      <ContactsTable
        contacts={[CONTACT_ROW]}
        orderBy="last_activity_at"
        orderDir="desc"
        onSort={() => {}}
      />,
    ),
  );
}

async function openExclusao() {
  buildTable();
  fireEvent.click(screen.getByTitle("Delete contact"));
}

describe("'Delete contact?' dialog — the warning before clicking", () => {
  it("with commitment: name the link and take it to the Agenda", async () => {
    getMock.mockResolvedValue({ data: { por_tabela: { calendar_appointments: 1 } } });

    await openExclusao();

    expect(
      await screen.findByText(
        "This contact has 1 appointment in the Calendar. Cancel or delete the appointment before deleting the contact.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Calendar" })).toHaveAttribute(
      "href",
      "/app/agenda",
    );
    expect(getMock).toHaveBeenCalledWith(`/api/v1/contacts/${CONTACT}/vinculos`);
  });

  it("no link: no warning, and the deletion passes", async () => {
    getMock.mockResolvedValue({ data: { por_tabela: {} } });

    await openExclusao();

    expect(await screen.findByText("Delete contact?")).toBeInTheDocument();
    expect(screen.queryByText(/This contact has/i)).toBeNull();
    expect(screen.getByText(/and the associated conversation, if any/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));


    await waitFor(() =>
      expect(deleteMock).toHaveBeenCalledWith(`/api/v1/contacts/${CONTACT}`),
    );
  });
});
