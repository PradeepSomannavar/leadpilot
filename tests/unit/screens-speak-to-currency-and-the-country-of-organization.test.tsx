import { readFileSync } from "node:fs";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render as renderRTL, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { COUNTRY_PROFILES, type CountryProfile } from "@/lib/legal/country-profile";

const orgActive = vi.hoisted(() => ({ atual: null as { currency?: string | null; country?: string | null } | null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => orgActive.atual,
  useAuth: () => ({ activeOrg: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));

import { CustomFieldsEditor } from "@/components/contacts/CustomFieldsEditor";
import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { LeadFieldsForm } from "@/components/kanban/LeadFieldsForm";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

const XISTAO: CountryProfile = {
  codigo: "XI",
  nome: "Xistão",


  empresa: { rotuloNomeLegal: "Razão do Xistão", rotuloNumero: "CNPJ do Xistão" },

  papel: { controlador: "Controlador do Xistão", encarregado: "Encarregado do Xistão" },
  telefoneExemplo: "+999123456789",
  documento: {
    rotulo: "Bilhete",
    exemplo: "003862011LA042",
    regra: "confere a forma, não o dígito",
    mensagemInvalido: "Bilhete inválido",
    confereDigito: false,
    apelidosDoCabecalho: ["bilhete"],
    valida: () => true,
    normaliza: (v) => v,
  },
  idioma: "xi-XI",
  fusoDoSugerido: "UTC",
  lei: null,
  calendario: { feriados: [], rotulo: "feriados do Xistão" },
  padroesDePii: [],
};

const DEAL = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Deal",
  description: null,
  value_cents: 24990,
  currency: "EUR",
  stage_id: "22222222-2222-4222-8222-222222222222",
  expected_close_date: null,
  tags: [],
  custom_fields: {},
} as never;


function render(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderRTL(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeAll(() => {
  COUNTRY_PROFILES.XI = XISTAO;
});

afterEach(() => {
  cleanup();
  orgActive.atual = null;
  vi.clearAllMocks();
});

const PIPELINE = "33333333-3333-4333-8333-333333333333";

describe("business value uses the right currency — and so does the echo below the field", () => {
  it("ALREADY RECORDED deal rules the currency, even if the company changed it later", () => {


    orgActive.atual = { currency: "BRL", country: null };
    render(<LeadFieldsForm lead={DEAL} pipelineId={PIPELINE} />);
    expect(screen.getByText(/Valor \(€\)/)).toBeTruthy();
    expect(screen.getByText(/= 249,90/)).toBeTruthy();
    expect(screen.queryByText(/R\$/)).toBeNull();
  });

  it("currency WITHOUT cents: eco uses the business ruler, not the one for smaller units", () => {
    orgActive.atual = { currency: "PYG", country: null };
    render(
      <LeadFieldsForm
        lead={{ ...(DEAL as object), currency: "PYG", value_cents: 12_500_000 } as never}
        pipelineId={PIPELINE}
      />,
    );
    expect(screen.getByText(/= Gs\.\s?125\.000$/)).toBeTruthy();
  });

  it("business without recorded currency falls into the organization's hands", () => {
    orgActive.atual = { currency: "EUR", country: null };
    render(<LeadFieldsForm lead={{ ...(DEAL as object), currency: null } as never} pipelineId={PIPELINE} />);
    expect(screen.getByText(/Valor \(€\)/)).toBeTruthy();
  });

  it("and those who are in real continue reading 'Value (R$)'", () => {
    orgActive.atual = { currency: "BRL", country: null };
    render(<LeadFieldsForm lead={{ ...(DEAL as object), currency: "BRL" } as never} pipelineId={PIPELINE} />);
    expect(screen.getByText(/Value \(R\$\)/)).toBeTruthy();
    expect(screen.getByText(/= R\$\s?249,90/)).toBeTruthy();
  });

  it("NEW business is born in the organization’s currency", () => {
    orgActive.atual = { currency: "EUR", country: null };
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId={PIPELINE}
        stages={[{ id: "44444444-4444-4444-8444-444444444444", name: "New" } as never]}
      />,
    );
    expect(screen.getByText(/Valor \(€\)/)).toBeTruthy();
  });
});

describe("the document and telephone example follow the country of the organization", () => {
  it("country with its own document: the label and the two examples are theirs", () => {
    orgActive.atual = { currency: "EUR", country: "XI" };
    render(<NewContactDialog open onOpenChange={() => {}} />);
    expect(screen.getByText(/Bilhete \(opcional\)/)).toBeTruthy();
    expect(screen.getByPlaceholderText("+999123456789")).toBeTruthy();
    expect(screen.getByPlaceholderText("003862011LA042")).toBeTruthy();
  });

  it("and the screen is validated by the SAME server ruler", async () => {


    orgActive.atual = { currency: "EUR", country: "XI" };
    api.post.mockResolvedValue({ data: { contact: { id: "c1" }, action: "created" } });
    const user = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    await user.type(screen.getByLabelText(/Phone/i), "+351912345678");
    await user.type(screen.getByLabelText(/Bilhete/i), "003862011LA042");
    await user.click(screen.getByRole("button", { name: /Create contact/i }));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
  });

  it("and the telephone error teaches the country's DDI, not Brazil's", async () => {
    orgActive.atual = { currency: "EUR", country: "XI" };
    const user = userEvent.setup();
    render(<NewContactDialog open onOpenChange={() => {}} />);

    await user.type(screen.getByLabelText(/Phone/i), "912345678");
    await user.click(screen.getByRole("button", { name: /Create contact/i }));

    expect(await screen.findByText(/\+999123456789/)).toBeTruthy();
    expect(screen.queryByText(/\+5511999998888/)).toBeNull();
  });

  it("the contact EDITION uses the same ruler, not the Brazilian one", async () => {
    orgActive.atual = { currency: "EUR", country: "XI" };
    const user = userEvent.setup();
    render(
      <EditContactDialog
        open
        onOpenChange={() => {}}
        contact={{ id: "c1", display_name: "Rita", name: "Rita", phone_number: null, email: null, tags: [], custom_fields: {} } as never}
      />,
    );

    const phone = screen.getByLabelText(/Phone/i);
    await user.clear(phone);
    await user.type(phone, "912345678");
    await user.click(screen.getByRole("button", { name: /Save/i }));

    expect(await screen.findByText(/\+999123456789/)).toBeTruthy();
    expect(screen.queryByText(/\+5511999998888/)).toBeNull();
  });

  it("phone custom field also shows country example", () => {
    orgActive.atual = { currency: "EUR", country: "XI" };
    render(
      <CustomFieldsEditor
        mode="contact"
        fields={[{ key: "tel", label: "Telemóvel", type: "phone" } as never]}
        value={{}}
        onChange={() => {}}
      />,
    );
    expect(screen.getByPlaceholderText("+999123456789")).toBeTruthy();
  });

  it("without a declared country, Brazil applies — nothing changes for those who already use it", () => {
    orgActive.atual = { currency: "BRL", country: null };
    render(<NewContactDialog open onOpenChange={() => {}} />);
    expect(screen.getByText(/CPF \(optional\)/)).toBeTruthy();
    expect(screen.getByPlaceholderText("+5511999998888")).toBeTruthy();
  });
});

describe("the active organization brings currency and country to the customer", () => {
  it("the membership embed asks for both columns", () => {
    const source = readFileSync("lib/auth/server.ts", "utf8");
    expect(source).toMatch(/organizations!user_organizations_organization_id_fkey\(display_name, locale, timezone, currency, country, status, suspended_kind\)/);
    expect(source).toContain("currency: org?.currency ?? null");
    expect(source).toContain("country: org?.country ?? null");
  });
});
