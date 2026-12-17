import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContactDetailClient } from "@/app/app/contacts/[id]/_client";
import { consentWithNotInterested } from "@/lib/lgpd/not-interested";
import type { Contact } from "@/lib/types/contacts";

const role = vi.hoisted(() => ({ atual: "admin" }));
const session = vi.hoisted(() => ({ support: null as null | { access_mode: string } }));
const markMutate = vi.hoisted(() => vi.fn());
const undoMutate = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-1", name: "Store", role: role.atual, cliente_pela_agenda: false }),
  useAuth: () => ({
    user: { id: "u-1", is_platform_admin: false, support: session.support },
    activeOrg: { orgId: "org-1", name: "Store", role: role.atual, cliente_pela_agenda: false },
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({ isLoading: false, isError: false, data: { data: contact }, refetch: vi.fn() }),
}));
vi.mock("@/hooks/contacts/useNotInterested", () => ({
  useMarkNotInterested: () => ({ mutate: markMutate, isPending: false }),
  useUndoNotInterested: () => ({ mutate: undoMutate, isPending: false }),
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({ useDefaultPipeline: () => ({ data: null }) }));
vi.mock("@/components/contacts/TimelineView", () => ({ TimelineView: () => null }));
vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
vi.mock("@/components/contacts/AnonymizeDialog", () => ({ AnonymizeDialog: () => null }));
vi.mock("@/components/contacts/DataProposals", () => ({ DataProposals: () => null }));
vi.mock("@/components/kanban/ConversationInDossier", () => ({ DossierConversation: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));

const BASE = {
  id: "c-1",
  organization_id: "org-1",
  name: "Oficina do Zé",
  display_name: "Oficina do Zé",
  email: null,
  email_normalized: null,
  phone_number: "+5585999998888",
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
  source: "prospecting",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-01-01T10:00:00.000Z",
  updated_at: "2026-01-01T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

let contact: Contact = BASE;

function openRecord(consent: Record<string, unknown>, extra: Partial<Contact> = {}) {
  contact = { ...BASE, consent, ...extra };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const withQuery = (ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
  render(withQuery(<ContactDetailClient contactId="c-1" />));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Oficina do Zé");
}

const REFUSAL = consentWithNotInterested({}, { agora: "2026-11-14T12:00:00.000Z", origem: "conversa_de_prospeccao" })!;

beforeEach(() => {
  role.atual = "admin";
  session.support = null;
  markMutate.mockClear();
  undoMutate.mockClear();
});

describe("plug · no interest", () => {
  it("anonymized contact does not see the button (route would return 403)", () => {
    role.atual = "agent";
    openRecord({}, { is_anonymized: true, anonymized_at: "2026-11-01T00:00:00.000Z" });
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });

  it("read-only support does not see the button", () => {
    session.support = { access_mode: "support_readonly" };
    openRecord({});
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });

  it("attendant sees the button, and dial confirms before recording", async () => {
    role.atual = "agent";
    openRecord({});
    await userEvent.click(screen.getByTestId("marcar-sem-interesse"));
    expect(markMutate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Only an administrator can undo it, in the LGPD tab\./)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Mark as not interested" }));
    expect(markMutate).toHaveBeenCalledTimes(1);
  });

  it("with the refusal recorded: seal in the header, without button, and the undo in the LGPD tab", async () => {
    openRecord(REFUSAL);
    expect(screen.getByText("Not interested in offers")).toBeInTheDocument();
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: "LGPD" }));
    const card = await screen.findByTestId("recusa-de-ofertas");
    expect(card).toHaveTextContent("in the prospecting conversation");
    expect(card).toHaveTextContent("14/11/2026");

    await userEvent.click(within(card).getByTestId("desfazer-sem-interesse"));
    expect(undoMutate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Undo refusal" }));
    expect(undoMutate).toHaveBeenCalledTimes(1);
  });

  it("refusal coming from capture: no button above, no undo here", async () => {
    openRecord({ marketing: { declined_at: "2026-02-01T00:00:00Z" } });
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
    expect(screen.queryByText("Not interested in offers")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "LGPD" }));
    expect(screen.queryByTestId("recusa-de-ofertas")).toBeNull();
  });

  it("manager does not reach the undo: the LGPD tab is for administrators only", () => {
    role.atual = "manager";
    openRecord(REFUSAL);
    expect(screen.getByText("Not interested in offers")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "LGPD" })).toBeNull();
    expect(screen.queryByTestId("desfazer-sem-interesse")).toBeNull();
  });

  it("refusal marked by the button (conversation card or panel): the card says it was the team", async () => {


    openRecord(consentWithNotInterested({}, { agora: "2026-11-14T12:00:00.000Z", origem: "ficha" })!);
    await userEvent.click(screen.getByRole("tab", { name: "LGPD" }));
    const card = await screen.findByTestId("recusa-de-ofertas");
    expect(card).toHaveTextContent("by the team");
    expect(card).not.toHaveTextContent("in the prospecting conversation");
  });

  it("with date, the card says when: \"Refusal registered on 11/14/2026, by staff.\"", async () => {
    openRecord(consentWithNotInterested({}, { agora: "2026-11-14T12:00:00.000Z", origem: "ficha" })!);
    await userEvent.click(screen.getByRole("tab", { name: "LGPD" }));
    const card = await screen.findByTestId("recusa-de-ofertas");
    expect(card).toHaveTextContent("Refusal recorded on 14/11/2026, by the team.");
  });

  it("with no legible date, the sentence doesn't break: \"Refusal recorded by staff.\"", async () => {


    openRecord({ marketing: { granted: false, motivo: "sem_interesse", origem: "ficha" } });
    await userEvent.click(screen.getByRole("tab", { name: "LGPD" }));
    const card = await screen.findByTestId("recusa-de-ofertas");
    expect(card).toHaveTextContent("Refusal recorded by the team.");
    expect(card).not.toHaveTextContent("Refusal recorded on");
    expect(card).not.toHaveTextContent(", pela equipe");
  });

  it("no date and arrival of prospecting: \"Refusal registered in the prospecting conversation.\"", async () => {
    openRecord({ marketing: { granted: false, declined_at: "data ruim", motivo: "sem_interesse", origem: "conversa_de_prospeccao" } });
    await userEvent.click(screen.getByRole("tab", { name: "LGPD" }));
    const card = await screen.findByTestId("recusa-de-ofertas");
    expect(card).toHaveTextContent("Refusal recorded in the prospecting conversation.");
    expect(card).not.toHaveTextContent("Refusal recorded on");
  });

  it("reader (viewer) does not see the button", () => {
    role.atual = "viewer";
    openRecord({});
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });
});
