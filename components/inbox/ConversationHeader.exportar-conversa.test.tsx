import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationHeader } from "./ConversationHeader";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const state = vi.hoisted(() => ({
  auth: {
    user: { id: "u1", support: null } as Record<string, unknown>,
    activeOrg: null as null | { role: string },
  },
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => state.auth,
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useReleaseConversation", () => ({
  useReleaseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useReopenConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useArchiveConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useResumeAiAttendance", () => ({
  useResumeAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/usePauseAiAttendance", () => ({
  usePauseAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useIaComDono", () => ({
  useIaComDono: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/contacts/usePersonalContact", () => ({
  useMarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
  useUnmarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomaticoAtivo: () => ({ data: true }),
}));
vi.mock("@/hooks/inbox/useEnderecoDaResposta", () => ({
  useEnderecoDaResposta: () => ({ data: undefined }),
}));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/inbox/FaixaDaCarteira", () => ({ FaixaDaCarteira: () => null }));
vi.mock("@/components/inbox/ReassignDialog", () => ({ ReassignDialog: () => null }));
vi.mock("@/components/inbox/JanelaSelo", () => ({ JanelaSelo: () => null }));
vi.mock("@/components/inbox/ChannelLogo", () => ({ ChannelLogo: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));
vi.mock("@/components/inbox/VideoCallButton", () => ({ VideoCallButton: () => null }));
vi.mock("@/components/inbox/ParticipantesDaConversa", () => ({
  ParticipantesDaConversa: () => null,
  DialogoDeConvite: () => null,
}));
vi.mock("@/components/inbox/SnoozeButton", () => ({
  SnoozeButton: () => <button type="button">Lembrar</button>,
}));
vi.mock("@/components/agenda/ReservarServicoNaConversa", () => ({
  ItemReservarServico: () => null,
  ReservarServicoNaConversa: () => null,
}));

const CONVERSATION = {
  id: "conv-1",
  organization_id: "org-1",
  contact_id: "contato-1",
  status: "open",
  assigned_to_user_id: null,
  assigned_to_user_name: null,
  assignee_kind: "ai",
  bot_silenced_until: null,
  snooze_until: null,
  service_revision: 3,
  is_group: false,
  tags: [],
  contacts: {
    id: "contato-1",
    display_name: "Fulana",
    name: null,
    phone_number: "5511999",
    tags: [],
    is_blocked: false,
    is_personal: false,
    is_anonymized: false,
    force_human: false,
  },
  channel_sessions: null,
} as unknown as ConversationWithContact;

function mount() {
  return render(<ConversationHeader conversation={CONVERSATION} />);
}

async function openOMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
    button: 0,
    ctrlKey: false,
    pointerId: 1,
  });
  const content = await screen.findByTestId("menu-de-acoes-conteudo");
  expect(content, "o menu ⋯ não abriu").toBeTruthy();
  return content;
}

describe("#1982 — export conversation as PDF through the ⋯ menu", () => {
  beforeEach(() => {
    state.auth = { user: { id: "u1", support: null }, activeOrg: { role: "agent" } };
  });

  it("The item exists in the ⋯ menu and downloads through the existing route", async () => {
    mount();
    const menu = await openOMenu();

    const item = within(menu).getByTestId("exportar-conversa");
    expect(item.textContent?.trim()).toContain("Export conversation");
    expect(item.getAttribute("title")?.trim()).not.toBe("");

    expect(item.tagName).toBe("A");
    expect(item.getAttribute("href")).toBe("/api/v1/conversations/conv-1/export?formato=pdf");
    expect(item.hasAttribute("download")).toBe(true);
  });

  it("viewer cannot see the item — the route returns 403 for read-only users", async () => {
    state.auth = { user: { id: "u1", support: null }, activeOrg: { role: "viewer" } };
    mount();
    const menu = await openOMenu();

    expect(within(menu).queryByTestId("exportar-conversa")).toBeNull();
  });
});
