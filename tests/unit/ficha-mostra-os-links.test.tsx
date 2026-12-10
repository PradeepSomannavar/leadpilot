import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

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

function openRecord(customFields: Record<string, unknown>) {
  contact = { ...BASE, custom_fields: customFields };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const withQuery = (ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
  render(withQuery(<ContactDetailClient contactId="c-1" />));

  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Joana");
}


function rowOfLinks(): HTMLElement | null {
  const dt = screen.queryByText("Links", { selector: "dt" });
  return dt ? (dt.parentElement as HTMLElement) : null;
}

describe("the contact sheet shows the links", () => {
  it("⭐ recorded site link becomes a secure link, in another tab, after Phone", () => {
    openRecord({ link_site: "exemplo.com.br" });

    const row = rowOfLinks();
    expect(row).not.toBeNull();
    const site = screen.getByRole("link", { name: "Open Website" });
    expect(site).toHaveAttribute("href", "https://exemplo.com.br/");
    expect(site).toHaveAttribute("target", "_blank");
    expect(site).toHaveAttribute("rel", "noopener noreferrer");
    expect(row).toContainElement(site);
  });

  it("without any links: the 'Links' line does not appear", () => {
    openRecord({ cor_favorita: "azul" });

    expect(rowOfLinks()).toBeNull();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("⭐ javascript: recorded in the bank does not become a link, and the line disappears together", () => {
    openRecord({ link_site: "javascript:alert(1)" });

    expect(rowOfLinks()).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Website" })).toBeNull();
  });
});
