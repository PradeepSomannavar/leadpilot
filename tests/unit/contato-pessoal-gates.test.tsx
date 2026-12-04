import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationHeader } from "@/components/inbox/ConversationHeader";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const role = vi.hoisted(() => ({ atual: "agent" }));
const markMutate = vi.hoisted(() => vi.fn());
const uncheckMutate = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u1", support: null, is_platform_admin: false },
    activeOrg: { orgId: "org-1", role: role.atual },
  }),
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
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomaticoAtivo: () => ({ data: false }),
}));
vi.mock("@/hooks/contacts/usePersonalContact", () => ({
  useMarkPersonalContact: () => ({ mutate: markMutate, isPending: false }),
  useUnmarkPersonalContact: () => ({ mutate: uncheckMutate, isPending: false }),
}));
vi.mock("@/hooks/contacts/useCarteiraDoContato", () => ({
  useCarteiraDoContato: () => ({ data: { dono_user_id: null }, isLoading: false }),
  useDefinirCarteira: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/inbox/ReassignDialog", () => ({ ReassignDialog: () => null }));
vi.mock("@/components/inbox/SnoozeButton", () => ({ SnoozeButton: () => null }));
vi.mock("@/components/inbox/JanelaSelo", () => ({ JanelaSelo: () => null }));

vi.mock("@/hooks/inbox/useEnderecoDaResposta", () => ({
  useEnderecoDaResposta: () => ({ data: undefined }),
}));
vi.mock("@/components/inbox/ParticipantesDaConversa", () => ({
  ParticipantesDaConversa: () => null,
  DialogoDeConvite: () => null,
}));

vi.mock("@/components/agenda/ReservarServicoNaConversa", () => ({ ItemReservarServico: () => null, ReservarServicoNaConversa: () => null }));
vi.mock("@/components/inbox/ParticipantesDaConversa", () => ({
  ParticipantesDaConversa: () => null,
  DialogoDeConvite: () => null,
}));
vi.mock("@/components/inbox/ChannelLogo", () => ({ ChannelLogo: () => null }));
vi.mock("@/hooks/voice/useVoiceSessionStatus", () => ({
  useVoiceSessionStatus: () => ({ data: { configured: true, paired: true } }),
}));
vi.mock("@/components/voice/VoiceCallContext", () => ({
  useVoiceCall: () => ({ call: null, startCall: vi.fn() }),
}));

function conversation(personal: boolean | null): ConversationWithContact {
  return {
    id: "conv-1",
    organization_id: "org-1",
    contact_id: "contato-1",
    channel_session_id: "sess-1",
    channel: "whatsapp",
    status: "open",
    status_changed_at: new Date().toISOString(),
    service_revision: 3,
    assigned_to_user_id: null,
    assigned_to_user_name: null,
    assignee_kind: null,
    assigned_at: null,
    last_inbound_at: null,
    last_outbound_at: null,
    last_message_at: null,
    last_message_preview: null,
    unread_count_for_assignee: 0,
    is_group: false,
    group_chat_id: null,
    tags: [],
    metadata: {},
    snooze_until: null,
    contacts:
      personal === null
        ? null
        : {
            id: "contato-1",
            display_name: "Mãe",
            name: "Mãe",
            phone_number: "+5511999999999",
            tags: [],
            is_blocked: false,
            is_personal: personal,
            is_anonymized: false,
          },
    channel_sessions: null,
  } as unknown as ConversationWithContact;
}

beforeEach(() => {
  role.atual = "agent";
  markMutate.mockReset();
  uncheckMutate.mockReset();
});

async function openMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
    button: 0,
    ctrlKey: false,
    pointerId: 1,
  });
  return await screen.findByTestId("menu-de-acoes-conteudo");
}

describe("personal button gate in header", () => {
  it("attendant does not see either marking or unmarking", async () => {
    role.atual = "agent";
    const { unmount } = render(<ConversationHeader conversation={conversation(false)} />);
    const menu = await openMenu();
    expect(within(menu).queryByTestId("marcar-pessoal")).toBeNull();
    expect(within(menu).queryByTestId("desmarcar-pessoal")).toBeNull();
    unmount();
  });

  it("manager sees appointment in normal contact", async () => {
    role.atual = "manager";
    const { unmount } = render(<ConversationHeader conversation={conversation(false)} />);
    const menu = await openMenu();
    expect(within(menu).getByTestId("marcar-pessoal")).toBeTruthy();
    expect(within(menu).queryByTestId("desmarcar-pessoal")).toBeNull();
    unmount();
  });

  it("manager sees uncheck (and not check) in personal contact", async () => {
    role.atual = "manager";
    const { unmount } = render(<ConversationHeader conversation={conversation(true)} />);
    const menu = await openMenu();
    expect(within(menu).getByTestId("desmarcar-pessoal")).toBeTruthy();
    expect(within(menu).queryByTestId("marcar-pessoal")).toBeNull();
    unmount();
  });

  it("no contact, no button for anyone", async () => {
    role.atual = "manager";
    const { unmount } = render(<ConversationHeader conversation={conversation(null)} />);
    const menu = await openMenu();
    expect(within(menu).queryByTestId("marcar-pessoal")).toBeNull();
    expect(within(menu).queryByTestId("desmarcar-pessoal")).toBeNull();
    unmount();
  });

  it("marking asks for confirmation before changing", async () => {
    role.atual = "manager";
    const user = userEvent.setup();
    const { unmount } = render(<ConversationHeader conversation={conversation(false)} />);
    const menu = await openMenu();
    await user.click(within(menu).getByTestId("marcar-pessoal"));
    expect(markMutate).not.toHaveBeenCalled();
    expect(await screen.findByText("Mark this contact as personal?")).toBeTruthy();
    unmount();
  });

  it("deselecting is directly on the button", async () => {
    role.atual = "manager";
    const user = userEvent.setup();
    const { unmount } = render(<ConversationHeader conversation={conversation(true)} />);
    const menu = await openMenu();
    await user.click(within(menu).getByTestId("desmarcar-pessoal"));
    expect(uncheckMutate).toHaveBeenCalledTimes(1);
    unmount();
  });
});
