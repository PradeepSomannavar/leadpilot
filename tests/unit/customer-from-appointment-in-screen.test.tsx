import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContactDetailClient } from "@/app/app/contacts/[id]/_client";
import { ContactsListClient } from "@/app/app/contacts/_client";
import { ContactsTable } from "@/components/contacts/ContactsTable";
import { PipelinesClient } from "@/app/app/kanban/_client";
import type { Contact } from "@/lib/types/contacts";

let enabled = false;
const ORG = { orgId: "org-1", name: "Clínica", role: "admin", cliente_pela_agenda: false };
const USER = { id: "u-1", is_platform_admin: false, support: null };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ ...ORG, cliente_pela_agenda: enabled }),
  usePermission: () => true,
  useAuth: () => ({ user: USER, activeOrg: { ...ORG, cliente_pela_agenda: enabled } }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({ isLoading: false, isError: false, data: { data: CONTACT }, refetch: vi.fn() }),
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({ useDefaultPipeline: () => ({ data: null }) }));
vi.mock("@/components/contacts/TimelineView", () => ({ TimelineView: () => null }));
vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
vi.mock("@/components/contacts/AnonymizeDialog", () => ({ AnonymizeDialog: () => null }));
vi.mock("@/components/contacts/DataProposals", () => ({ DataProposals: () => null }));
vi.mock("@/components/kanban/ConversationInDossier", () => ({ DossierConversation: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));
vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: () => ({
    isLoading: false,
    isError: false,

    data: { pages: [{ data: [{ ...CONTACT, tags: [] }] }] },
    hasNextPage: false,
  }),
}));
vi.mock("@/components/contacts/NewContactDialog", () => ({ NewContactDialog: () => null }));
vi.mock("@/components/contacts/ImportContactsDialog", () => ({ ImportContactsDialog: () => null }));
vi.mock("@/components/contacts/MergeDialog", () => ({ MergeDialog: () => null }));
vi.mock("@/hooks/pipelines/usePipelines", () => ({
  useCreatePipeline: () => ({ isPending: false, mutate: vi.fn() }),
  useEditPipeline: () => ({ isPending: false, mutate: vi.fn() }),
  useArchivePipeline: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/app/app/kanban/_components/ImportLeads", () => ({ ImportLeads: () => null }));

const CONTACT = {
  id: "c-1",
  organization_id: "org-1",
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
  first_service_at: "2025-03-12T14:00:00.000Z",
  ai_opt_out: false,
} satisfies Contact;

function withQuery(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  enabled = false;
});

describe("'Customer' badge in contact list", () => {
  it("off: contact with frozen date DOES NOT receive a seal", () => {
    render(withQuery(<ContactsTable contacts={[CONTACT]} orderBy="last_activity_at" orderDir="desc" onSort={() => {}} />));
    expect(screen.queryByText("Client")).toBeNull();
  });

  it("connected: the same contact gets a seal", () => {
    enabled = true;
    render(withQuery(<ContactsTable contacts={[CONTACT]} orderBy="last_activity_at" orderDir="desc" onSort={() => {}} />));
    expect(screen.getByText("Client")).toBeInTheDocument();
  });
});

describe("'Customer from' in the contact form", () => {

  it("off: line does not appear", () => {
    render(withQuery(<ContactDetailClient contactId="c-1" />));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Joana");
    expect(screen.queryByText("Client since")).toBeNull();
  });

  it("on: the line appears with the date", () => {
    enabled = true;
    render(withQuery(<ContactDetailClient contactId="c-1" />));
    expect(screen.getByText("Client since")).toBeInTheDocument();
    expect(screen.getByText("12/03/2025")).toBeInTheDocument();
  });
});

describe("WhatsApp profile name in contact file", () => {
  it("identifies the field without exposing the technical label in English", () => {
    render(withQuery(<ContactDetailClient contactId="c-1" />));
    expect(screen.getByText("Name · WhatsApp")).toBeInTheDocument();
    expect(screen.queryByText("Display name")).toBeNull();
  });
});

describe("fixed 'customer' option in tag filter", () => {

  const buttonOfTag = () => screen.getByRole("button", { name: /^Tag:/ });

  it("off: no labels loaded, the filter has no option (disabled)", () => {
    render(withQuery(<ContactsListClient />));
    expect(buttonOfTag()).toBeDisabled();
  });

  it("on: 'client' is always there, so the filter opens", () => {
    enabled = true;
    render(withQuery(<ContactsListClient />));
    expect(buttonOfTag()).toBeEnabled();
  });
});

describe("customer funnel on the Funnels screen", () => {

  const PIPELINES = [
    { id: "f1", name: "Income", slug: "entrada", description: null, position: 1, is_default: true, is_client_pipeline: false },
    { id: "f2", name: "Clients", slug: "clientes", description: null, position: 2, is_default: false, is_client_pipeline: true },
  ];

  it("off: no button, no 'Customers' seal, and the footer points where to connect", () => {
    render(withQuery(<PipelinesClient funis={PIPELINES} arquivados={[]} podeGerenciar podeImportar />));
    expect(screen.queryByTestId("clientes-f1")).toBeNull();
    expect(screen.queryByTestId("clientes-f2")).toBeNull();

    expect(screen.getAllByText("Clients")).toHaveLength(1);
    expect(screen.getByTestId("funis-rodape-clientes")).toHaveTextContent(
      "To separate out who's already a client, turn on “Clients by calendar” in Settings › Appointment types.",
    );
    expect(screen.getByTestId("funis-rodape-ligar")).toHaveAttribute("href", "/app/settings/tenant/agenda");
  });

  it("on: button on each funnel, seal on marked, and routing footer", () => {
    enabled = true;
    render(withQuery(<PipelinesClient funis={PIPELINES} arquivados={[]} podeGerenciar podeImportar />));
    expect(screen.getByTestId("clientes-f1")).toHaveTextContent("Client pipeline");
    expect(screen.getByTestId("clientes-f2")).toHaveTextContent("Stop being the client pipeline");
    expect(screen.getAllByText("Clients")).toHaveLength(2);
    expect(screen.getByTestId("funis-rodape-clientes")).toHaveTextContent(
      "Anyone who already has an appointment scheduled enters through the client pipeline.",
    );
  });
});
