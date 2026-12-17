import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContactDetailClient } from "@/app/app/contacts/[id]/_client";
import type { Contact } from "@/lib/types/contacts";

const ORG = { orgId: "org-1", name: "Store", role: "admin", cliente_pela_agenda: false };
const USER = { id: "u-1", is_platform_admin: false, support: null };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ORG,
  useAuth: () => ({ user: USER, activeOrg: ORG }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({
    isLoading: false,
    isError: false,
    data: { data: contact },
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null }),
}));
vi.mock("@/components/contacts/TimelineView", () => ({ TimelineView: () => null }));
vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
vi.mock("@/components/contacts/AnonymizeDialog", () => ({ AnonymizeDialog: () => null }));
vi.mock("@/components/contacts/DataProposals", () => ({ DataProposals: () => null }));
vi.mock("@/components/kanban/ConversationInDossier", () => ({ DossierConversation: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));

const BASE = {
  id: "c-1",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: "Joana",
  email: null,
  email_normalized: null,
  phone_number: "+5511999998888",
  phone_type: "celular",
  phone_whatsapp: "sim",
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

let contact: Contact = BASE;

function openRecord(extra: Partial<Contact>) {
  contact = { ...BASE, ...extra };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const withQuery = (ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
  render(withQuery(<ContactDetailClient contactId="c-1" />));
  // Vacancy check: the record rendered.
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Joana");
}


function digitsDoTextOf(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\D/g, "");
}

describe("the contact sheet shows the extra telephone numbers", () => {
  it("with extra: the Phones block lists the main and extra, with type, WhatsApp, label and origin", () => {
    openRecord({
      additional_phones: [
        {
          id: "extra-1",
          phone_number: "+5521977776666",
          type: "celular",
          whatsapp: "nao_sei",
          label: "Trabalho",
          origin: "fusao",
          created_at: "2026-10-02T10:00:00.000Z",
        },
      ],
    });

    const titulo = screen.getByText("Phone numbers", { selector: "dt" });
    const block = titulo.parentElement as HTMLElement;
    expect(digitsDoTextOf(block)).toContain("5511999998888");
    expect(digitsDoTextOf(block)).toContain("5521977776666");
    expect(block).toHaveTextContent("Primary");
    expect(block).toHaveTextContent("Trabalho");
    expect(block).toHaveTextContent("WhatsApp: unknown");
    expect(block).toHaveTextContent("Came from merging records");

    expect(screen.queryByText("Phone", { selector: "dt" })).toBeNull();
  });

  it("the promoted extra's label appears in the main (#4242, item 2)", () => {


    openRecord({ phone_label: "Casa", additional_phones: [] });

    const block = screen.getByText("Phone", { selector: "dt" }).parentElement as HTMLElement;

    expect(block).toHaveTextContent("Casa");
  });

  it("without extra: the Telephone line remains as it is today, with the type next to the number", () => {
    openRecord({ additional_phones: [] });

    const titulo = screen.getByText("Phone", { selector: "dt" });
    const row = titulo.parentElement as HTMLElement;
    expect(digitsDoTextOf(row)).toContain("5511999998888");
    expect(row).toHaveTextContent("Mobile");
    expect(screen.queryByText("Phone numbers", { selector: "dt" })).toBeNull();
  });
});

describe("the paper-editable form (Spec 31, B2, item 7)", () => {
  const extraBase = {
    id: "ex-1",
    phone_number: "+5521977776666",
    type: "celular" as const,
    whatsapp: "nao_sei" as const,
    label: "Trabalho",
    origin: "manual" as const,
    created_at: "2026-10-02T10:00:00.000Z",
  };
  const roleOriginal = ORG.role;

  afterEach(() => {
    ORG.role = roleOriginal;
  });

  it("agent or above: the extra has 'Make main' and the main does not", () => {
    ORG.role = "agent";
    openRecord({ additional_phones: [extraBase] });


    expect(screen.getAllByRole("button", { name: "Make primary" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Add phone" })).toBeInTheDocument();
  });

  it("remove main with existing extra: button disabled, with tip", () => {
    ORG.role = "agent";
    openRecord({ additional_phones: [extraBase] });


    const [removeDoMain] = screen.getAllByRole("button", { name: "Remove" });

    expect(removeDoMain).toBeDisabled();
    expect(
      screen.getByText("Make another number primary before removing this one."),
    ).toBeInTheDocument();
  });

  it("read-only (viewer): no edit action appears", () => {
    ORG.role = "viewer";
    openRecord({ additional_phones: [extraBase] });


    const block = screen.getByText("Phone numbers", { selector: "dt" }).parentElement as HTMLElement;

    expect(within(block).queryByRole("button", { name: "Make primary" })).toBeNull();
    expect(within(block).queryByRole("button", { name: "Add phone" })).toBeNull();
    expect(within(block).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(block).toHaveTextContent("Trabalho");
  });
});
