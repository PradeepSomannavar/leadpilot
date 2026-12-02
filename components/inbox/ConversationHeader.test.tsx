import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationHeader } from "./ConversationHeader";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import type { EnderecoDaResposta } from "@/hooks/inbox/useEnderecoDaResposta";

const closeMutate = vi.hoisted(() => vi.fn());
const archiveMutate = vi.hoisted(() => vi.fn());
const startCall = vi.hoisted(() => vi.fn());
const claimMutate = vi.hoisted(() => vi.fn());
const response = vi.hoisted(() => ({ endereco: undefined as EnderecoDaResposta | undefined }));
const aiWithOwnerMutate = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "u1", support: null } }),
}));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: claimMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useReleaseConversation", () => ({
  useReleaseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: closeMutate, isPending: false }),
  useReopenConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useArchiveConversation: () => ({ mutate: archiveMutate, isPending: false }),
}));
vi.mock("@/hooks/inbox/useResumeAiAttendance", () => ({
  useResumeAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/usePauseAiAttendance", () => ({
  usePauseAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useIaComDono", () => ({
  useIaComDono: () => ({ mutate: aiWithOwnerMutate, isPending: false }),
}));
vi.mock("@/hooks/contacts/usePersonalContact", () => ({
  useMarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
  useUnmarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomaticoAtivo: () => ({ data: false }),
}));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/hooks/inbox/useEnderecoDaResposta", () => ({
  useEnderecoDaResposta: () => ({
    data: response.endereco ? { data: response.endereco } : undefined,
  }),
}));
vi.mock("@/components/inbox/FaixaDaCarteira", () => ({ FaixaDaCarteira: () => null }));
vi.mock("@/components/inbox/ReassignDialog", () => ({ ReassignDialog: () => null }));
vi.mock("@/components/inbox/SnoozeButton", () => ({ SnoozeButton: () => null }));
vi.mock("@/components/inbox/JanelaSelo", () => ({ JanelaSelo: () => null }));
vi.mock("@/components/inbox/ParticipantesDaConversa", () => ({
  ParticipantesDaConversa: () => null,
  DialogoDeConvite: () => null,
}));
vi.mock("@/components/inbox/ChannelLogo", () => ({ ChannelLogo: () => null }));
vi.mock("@/hooks/voice/useVoiceSessionStatus", () => ({
  useVoiceSessionStatus: () => ({ data: { configured: true, paired: true } }),
}));
vi.mock("@/components/voice/VoiceCallContext", () => ({
  useVoiceCall: () => ({ call: null, startCall }),
}));

function conversationLocal(status: string): ConversationWithContact {
  return {
    id: "conv-1",
    organization_id: "org-1",
    contact_id: "contato-1",
    channel_session_id: "sess-1",
    channel: "whatsapp",
    status,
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
    contacts: null,
    channel_sessions: null,
  } as unknown as ConversationWithContact;
}

async function openOMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
    button: 0,
    ctrlKey: false,
    pointerId: 1,
  });
  return await screen.findByTestId("menu-de-acoes-conteudo");
}

beforeEach(() => {
  closeMutate.mockReset();
  archiveMutate.mockReset();
  startCall.mockReset();
  claimMutate.mockReset();
  response.endereco = undefined;
  aiWithOwnerMutate.mockReset();
});

describe("ConversationHeader — AI with owner (#3967)", () => {
  it("An UNOWNED conversation shows no switch because no owner needs preserving", async () => {
    render(<ConversationHeader conversation={conversationLocal("open")} />);
    await openOMenu();
    expect(screen.queryByTestId("ia-com-o-dono")).toBeNull();
  });

  it("Owned conversation: when disabled, enables with one click", async () => {
    const current = conversationLocal("claimed");
    current.assigned_to_user_id = "u1";
    render(<ConversationHeader conversation={current} />);
    await openOMenu();

    const item = screen.getByTestId("ia-com-o-dono");
    expect(item).toHaveAttribute("role", "menuitemcheckbox");
    expect(item).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByTestId("badge-ia-com-o-dono")).toBeNull();
    fireEvent.click(item);
    expect(aiWithOwnerMutate).toHaveBeenCalledWith({ conversation_id: "conv-1", ligado: true });
  });

  it("Enabled mode: marked in the menu with a visible badge; clicking disables it", async () => {
    const currentLocal = conversationLocal("claimed");
    currentLocal.assigned_to_user_id = "u1";
    (currentLocal as { metadata: unknown }).metadata = { ai_com_dono: true };
    render(<ConversationHeader conversation={currentLocal} />);
    expect(screen.getByTestId("badge-ia-com-o-dono")).toHaveTextContent("AI with the owner");
    await openOMenu();

    const item = screen.getByTestId("ia-com-o-dono");
    expect(item).toHaveAttribute("aria-checked", "true");
    fireEvent.click(item);
    expect(aiWithOwnerMutate).toHaveBeenCalledWith({ conversation_id: "conv-1", ligado: false });
  });

  it("Enabled mode with automatic response suppressed: the reason badge speaks, not the mode badge", () => {
    const currentLocal2 = conversationLocal("claimed");
    currentLocal2.assigned_to_user_id = "u1";
    (currentLocal2 as { metadata: unknown }).metadata = { ai_com_dono: true };
    currentLocal2.bot_silenced_until = "infinity";
    render(<ConversationHeader conversation={currentLocal2} />);
    expect(screen.getByTestId("badge-atendimento-humano")).toBeInTheDocument();
    expect(screen.queryByTestId("badge-ia-com-o-dono")).toBeNull();
  });

  it("A closed conversation shows neither switch nor badge", async () => {
    const currentLocal3 = conversationLocal("closed");
    currentLocal3.assigned_to_user_id = "u1";
    (currentLocal3 as { metadata: unknown }).metadata = { ai_com_dono: true };
    render(<ConversationHeader conversation={currentLocal3} />);
    expect(screen.queryByTestId("badge-ia-com-o-dono")).toBeNull();
    await openOMenu();
    expect(screen.queryByTestId("ia-com-o-dono")).toBeNull();
  });
});

describe("ConversationHeader — takeover is the way out of the lock (#3012)", () => {
  it("Appears and takes over an UNOWNED conversation", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={conversationLocal("open")} />);

    const buttonLocal = screen.getByRole("button", { name: "Take over" });
    await user.click(buttonLocal);

    expect(claimMutate).toHaveBeenCalledWith({
      conversation_id: "conv-1",
      expected_assignee: null,
    });
  });

  it("Remains visible when the conversation is already claimed by ANOTHER attendant", () => {
    const currentLocal4 = conversationLocal("open");
    currentLocal4.assigned_to_user_id = "u2";
    render(<ConversationHeader conversation={currentLocal4} />);

    expect(screen.getByRole("button", { name: "Take over" })).toBeInTheDocument();
  });
});

describe("ConversationHeader — voice call in Inbox", () => {
  it("Shows the call action and calls the conversation contact", async () => {
    const user = userEvent.setup();
    const currentLocal5 = conversationLocal("open");
    currentLocal5.contacts = {
      id: "contato-1",
      display_name: "Raphael",
      name: "Raphael",
      phone_number: "+5511999999999",
      tags: [],
      is_blocked: false,
      is_personal: false,
      is_anonymized: false,
    };
    render(<ConversationHeader conversation={currentLocal5} />);

    await openOMenu();
    await user.click(screen.getByTestId("acao-chamar"));
    expect(startCall).toHaveBeenCalledWith("contato-1");
  });

  it("Does not offer an individual call for a group", async () => {
    const currentLocal6 = conversationLocal("open");
    currentLocal6.is_group = true;
    currentLocal6.contacts = {
      id: "contato-1",
      display_name: "Group",
      name: "Group",
      phone_number: "+5511999999999",
      tags: [],
      is_blocked: false,
      is_personal: false,
      is_anonymized: false,
    };
    render(<ConversationHeader conversation={currentLocal6} />);
    const menu = await openOMenu();
    expect(within(menu).queryByTestId("acao-chamar")).toBeNull();
  });
});

describe("ConversationHeader — close and archive through AlertDialog", () => {
  it("Closing requires confirmation and happens only after clicking inside the dialog", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={conversationLocal("open")} />);

    await user.click(screen.getByRole("button", { name: "Close" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Close this conversation?")).toBeTruthy();
    expect(closeMutate).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(closeMutate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialogo2 = await screen.findByRole("alertdialog");
    await user.click(within(dialogo2).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(closeMutate).toHaveBeenCalledTimes(1));
    expect(closeMutate).toHaveBeenCalledWith({
      conversation_id: "conv-1",
      expected_revision: 3,
    });
  });

  it("Archiving an open conversation warns that customer service closes too", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={conversationLocal("open")} />);

    await openOMenu();
    await user.click(screen.getByTestId("acao-arquivar"));

    const dialogLocal = await screen.findByRole("alertdialog");
    expect(within(dialogLocal).getByText("Archive this conversation?")).toBeTruthy();
    expect(
      within(dialogLocal).getByText(
        "Archiving closes this support session and stores the conversation in the history. If the client writes again, it comes back.",
      ),
    ).toBeTruthy();
    expect(archiveMutate).not.toHaveBeenCalled();

    await user.click(within(dialogLocal).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(archiveMutate).toHaveBeenCalledTimes(1));
    expect(archiveMutate).toHaveBeenCalledWith({
      conversation_id: "conv-1",
      expected_revision: 3,
    });
  });

  it("Archiving an already closed conversation does not repeat the closure warning", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={conversationLocal("closed")} />);

    await openOMenu();
    await user.click(screen.getByTestId("acao-arquivar"));

    const dialogLocal2 = await screen.findByRole("alertdialog");
    expect(within(dialogLocal2).getByText("Archive this conversation?")).toBeTruthy();
    expect(
      screen.queryByText(
        "Archiving closes this support session and stores the conversation in the history. If the client writes again, it comes back.",
      ),
    ).toBeNull();
  });
});

describe("ConversationHeader — search within the conversation (#1793)", () => {
  it("The button exists only with a handler and opens search without customer-service actions", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ConversationHeader conversation={conversationLocal("open")} />);
    expect(screen.queryByRole("button", { name: "Search this conversation" })).toBeNull();

    const search = vi.fn();
    rerender(
      <ConversationHeader conversation={conversationLocal("open")} onBuscar={search} buscaAberta={false} />,
    );
    const buttonLocal2 = screen.getByRole("button", { name: "Search this conversation" });
    expect(buttonLocal2).toHaveAttribute("aria-expanded", "false");
    await user.click(buttonLocal2);
    expect(search).toHaveBeenCalledOnce();
    expect(closeMutate).not.toHaveBeenCalled();
    expect(archiveMutate).not.toHaveBeenCalled();
  });
});

describe("ConversationHeader — close a conversation for a contact held by the team (#3313)", () => {
  function withLock(force_human: boolean, status = "open"): ConversationWithContact {
    const currentLocal7 = conversationLocal(status);
    currentLocal7.contacts = {
      id: "contato-1",
      display_name: "Raphael",
      name: "Raphael",
      phone_number: "+5511999999999",
      tags: [],
      is_blocked: false,
      is_personal: false,
      is_anonymized: false,
      force_human,
    } as unknown as ConversationWithContact["contacts"];
    return currentLocal7;
  }

  it("Locked contact: the dialog asks and return-to-automatic starts CHECKED", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={withLock(true)} />);

    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialogLocal3 = await screen.findByRole("alertdialog");

    expect(within(dialogLocal3).getByTestId("escolha-ao-fechar")).toBeTruthy();
    expect(within(dialogLocal3).getByTestId("fechar-devolver-ao-automatico")).toBeChecked();
    expect(within(dialogLocal3).getByTestId("fechar-manter-com-a-equipe")).not.toBeChecked();

    await user.click(within(dialogLocal3).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(closeMutate).toHaveBeenCalledTimes(1));
    expect(closeMutate).toHaveBeenCalledWith({
      conversation_id: "conv-1",
      expected_revision: 3,
      devolver_ao_automatico: true,
    });
  });

  it("Keep with the team closes and sends DO NOT release — the lock remains", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={withLock(true)} />);

    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialogLocal4 = await screen.findByRole("alertdialog");

    await user.click(within(dialogLocal4).getByTestId("fechar-manter-com-a-equipe"));
    expect(within(dialogLocal4).getByTestId("fechar-manter-com-a-equipe")).toBeChecked();
    expect(within(dialogLocal4).getByTestId("fechar-devolver-ao-automatico")).not.toBeChecked();

    await user.click(within(dialogLocal4).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(closeMutate).toHaveBeenCalledTimes(1));
    expect(closeMutate).toHaveBeenCalledWith({
      conversation_id: "conv-1",
      expected_revision: 3,
      devolver_ao_automatico: false,
    });
  });

  it("Canceling and reopening restores the CHECKED DEFAULT instead of retaining the choice", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={withLock(true)} />);

    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialogLocal5 = await screen.findByRole("alertdialog");
    await user.click(within(dialogLocal5).getByTestId("fechar-manter-com-a-equipe"));
    await user.click(within(dialogLocal5).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialogo2 = await screen.findByRole("alertdialog");
    expect(within(dialogo2).getByTestId("fechar-devolver-ao-automatico")).toBeChecked();
    expect(closeMutate).not.toHaveBeenCalled();
  });

  it("Without the lock, asks nothing and closing is unchanged", async () => {
    const user = userEvent.setup();
    render(<ConversationHeader conversation={withLock(false)} />);

    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialogLocal6 = await screen.findByRole("alertdialog");

    expect(within(dialogLocal6).queryByTestId("escolha-ao-fechar")).toBeNull();

    await user.click(within(dialogLocal6).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(closeMutate).toHaveBeenCalledTimes(1));
    expect(closeMutate).toHaveBeenCalledWith({
      conversation_id: "conv-1",
      expected_revision: 3,
    });
  });
});

describe("ConversationHeader — which number sends the reply (Spec 31, B2)", () => {
  function withPhone(): ConversationWithContact {
    const currentLocal8 = conversationLocal("open");
    currentLocal8.contacts = {
      id: "contato-1",
      display_name: "Raphael",
      name: "Raphael",
      phone_number: "+5511999990001",
      tags: [],
    } as unknown as ConversationWithContact["contacts"];
    return currentLocal8;
  }
  const ofExtra: EnderecoDaResposta = {
    phone_number: "+5511999990002",
    via: "ultima_recebida",
    has_extras: true,
    follows_last_inbound: true,
  };

  it("With an extra number on the channel following the latest inbound message, shows that extra number", () => {
    response.endereco = ofExtra;
    render(<ConversationHeader conversation={withPhone()} />);

    expect(screen.getByTestId("resposta-sai-por")).toHaveTextContent(
      "The reply goes out through: +5511999990002",
    );
  });

  it("The row has the full number in title so 768px truncation does not hide it (#4242, item 3)", () => {
    response.endereco = ofExtra;
    render(<ConversationHeader conversation={withPhone()} />);

    const row = screen.getByTestId("resposta-sai-por");
    const title = row.getAttribute("title") ?? "";
    expect(title).toBe(row.textContent);
    expect(title.replace(/\D/g, "")).toContain((ofExtra.phone_number ?? "").replace(/\D/g, ""));
  });

  it.each<[string, Partial<EnderecoDaResposta>]>([
    ["a ficha não tem extra", { has_extras: false }],
    ["o canal responde pelo principal", { follows_last_inbound: false }],
    ["a rota não devolveu número", { phone_number: null }],
  ])("No row when %s", (_, difference) => {
    response.endereco = { ...ofExtra, ...difference };
    render(<ConversationHeader conversation={withPhone()} />);

    expect(screen.queryByTestId("resposta-sai-por")).toBeNull();
  });
});
