import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContactsListClient } from "@/app/app/contacts/_client";
import type { Contact } from "@/lib/types/contacts";

let canEdit = true;

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-1", role: "viewer", cliente_pela_agenda: false }),
  usePermission: () => canEdit,
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/channels/ChannelPickerForConversation", () => ({
  useNewConversationWithChannelChoice: () => ({ iniciarConversa: vi.fn(), abrindo: false, seletor: null }),
}));
vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
vi.mock("@/components/contacts/NewContactDialog", () => ({ NewContactDialog: () => null }));
vi.mock("@/components/contacts/ImportContactsDialog", () => ({ ImportContactsDialog: () => null }));
vi.mock("@/components/contacts/MergeDialog", () => ({ MergeDialog: () => null }));

const CONTACT = {
  id: "c-1",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: null,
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
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-01-01T10:00:00.000Z",
  updated_at: "2026-01-01T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: () => ({
    isLoading: false,
    isError: false,
    data: { pages: [{ data: [CONTACT, { ...CONTACT, id: "c-2", name: "Rui Lima" }] }] },
    hasNextPage: false,
  }),
}));

function renderList() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ContactsListClient />
    </QueryClientProvider>,
  );
}

const checkboxes = () => screen.queryAllByRole("checkbox", { name: /^Select/ });

beforeEach(() => {
  canEdit = true;
});

describe("contact list checkboxes", () => {
  it("an editor sees a checkbox per row plus 'selecionar todas'", () => {
    renderList();
    // Positive control: the query finds checkboxes when present, so
    // zero in the case below means absence, not a blind probe.
    expect(checkboxes()).toHaveLength(3);
  });

  it("without contact.update (viewer), no checkboxes — neither per-row nor 'todas'", () => {
    canEdit = false;
    renderList();
    expect(screen.getByText("Joana Prado")).toBeInTheDocument();
    expect(checkboxes()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Select all visible contacts" })).toBeNull();
  });

    // Below `md`, the table header disappears (card list), along with its
    // "selecionar todas" checkbox: the button is the replacement entry point.
  it("the mobile 'Selecionar todos' button selects every row", async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Select all visible contacts" }));
    expect(checkboxes()).toHaveLength(3);
    for (const checkbox of checkboxes()) expect(checkbox).toHaveAttribute("aria-checked", "true");
  });
});
