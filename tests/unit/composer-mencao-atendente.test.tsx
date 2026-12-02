import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { membros: members } = vi.hoisted(() => ({
  membros: [
    { user_id: "ana-lima-0001", role: "agent", full_name: "Ana Lima" },
    { user_id: "ana-souza-0002", role: "agent", full_name: "Ana Souza" },
    { user_id: "carlos-0003", role: "agent", full_name: "Carlos Dias" },

    { user_id: "sem-nome-0004", role: "agent", full_name: null },
  ],
}));

const sendMock = vi.fn();
const createNoteMock = vi.fn();
const uploadMock = vi.fn();

vi.mock("@/hooks/inbox/useSendMessage", () => ({ useSendMessage: () => ({ mutate: sendMock, isPending: false }) }));
vi.mock("@/hooks/inbox/useCreateNote", () => ({ useCreateNote: () => ({ mutate: createNoteMock, isPending: false }) }));
vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: uploadMock, isPending: false }),
}));
vi.mock("@/hooks/inbox/useMessageTemplates", () => ({

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/inbox/useDraftReply", () => ({
  useDraftReply: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: members, isLoading: false }),
}));


vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "eu-mesmo-0000" } }),

  usePaisDaOrgAtiva: () => null,
}));
vi.mock("@/hooks/inbox/useTransferConversation", () => ({
  useTransferConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useContinuarPorOutroNumero", () => ({
  useContinuarPorOutroNumero: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "canal",
}));


window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

import { rotuloDoAtendente } from "@/lib/users/rotulo-do-atendente";

import { Composer } from "@/components/inbox/Composer";
import { ReassignDialog } from "@/components/inbox/ReassignDialog";

function renderComposer() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Composer conversationId="conv-1" />
    </QueryClientProvider>,
  );
}

function openModoNote() {
  renderComposer();
  fireEvent.click(screen.getByRole("button", { name: /Internal note/i }));
  return screen.getByLabelText(/Message/i);
}

async function type(text: string) {
  const field = screen.getByLabelText(/Message/i);
  fireEvent.change(field, { target: { value: text } });
  return field;
}

async function listMention() {
  return await screen.findByRole("listbox", { name: /Agents to mention/i });
}

describe("Composer — mention of attendants in internal note", () => {
  beforeEach(() => {
    sendMock.mockClear();
    createNoteMock.mockClear();
    uploadMock.mockClear();
  });

  it("@ in the note opens the org list and filters by what was typed", async () => {
    openModoNote();
    await type("fala com @an");

    const list = await listMention();
    expect(within(list).getByRole("option", { name: /ana lima/i })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /ana souza/i })).toBeInTheDocument();
    expect(within(list).queryByRole("option", { name: /carlos/i })).not.toBeInTheDocument();



    await type("fala com @carlos");
    const filtered = await listMention();
    expect(within(filtered).queryByRole("option", { name: /ana lima/i })).not.toBeInTheDocument();
    expect(within(filtered).getByRole("option", { name: /carlos dias/i })).toBeInTheDocument();
  });

  it("Those who do not have a name in the registry remain on the list — with the unique label, never with the ID (#3023)", async () => {
    openModoNote();
    await type("@");

    const list = await listMention();
    const option = within(list).getByRole("option", { name: /agent 3ck9/i });
    expect(option.textContent).toBe("Agent 3CK9");
    expect(option.textContent).not.toMatch(/sem-nome/);
    expect(option.textContent).not.toMatch(/sem-no/);
  });

  it("choosing someone who doesn't have a name puts the label in the field and the id ONLY in the token (#3023)", async () => {
    openModoNote();
    const field = await type("fala com @");
    const list = await listMention();
    fireEvent.click(within(list).getByRole("option", { name: /agent 3ck9/i }));


    expect(field).toHaveValue("fala com @Agent 3CK9 ");
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
    const sent = createNoteMock.mock.calls[0]![0] as { body: string };


    expect(sent.body).toBe("fala com @[Agent 3CK9](mencao:sem-nome-0004)");
  });

  it("choosing records the ID of the CHOSEN on its body — and that of the colleague with the same name does not", async () => {
    openModoNote();


    const field = await type("fala com @an");
    const list = await listMention();
    fireEvent.click(within(list).getByRole("option", { name: /ana lima/i }));


    expect(field).toHaveValue("fala com @Ana Lima ");


    fireEvent.change(field, { target: { value: "fala com @Ana Lima sobre o orçamento" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => expect(createNoteMock).toHaveBeenCalled());
    const sent = createNoteMock.mock.calls[0]![0] as { conversation_id: string; body: string };
    expect(sent.conversation_id).toBe("conv-1");
    expect(sent.body).toBe("fala com @[Ana Lima](mencao:ana-lima-0001) sobre o orçamento");
    expect(sent.body).not.toContain("ana-souza-0002");

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("arrows choose and Enter closes the mention instead of saving the note", async () => {
    openModoNote();
    const field = await type("oi @an");
    await listMention();

    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(createNoteMock).not.toHaveBeenCalled();
    expect(field).toHaveValue("oi @Ana Souza ");
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("Esc closes the list and then Enter saves the usual note", async () => {
    openModoNote();
    const field = await type("oi @an");
    await listMention();

    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: /Agents to mention/i })).not.toBeInTheDocument();

    fireEvent.keyDown(field, { key: "Enter" });
    expect(createNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "oi @an" }),
      expect.anything(),
    );
  });

  it("in RESPONSE the @ does not open any list: mention is a subject of note", () => {
    renderComposer();
    const field = screen.getByLabelText(/Message/i);
    fireEvent.change(field, { target: { value: "oi @an" } });

    expect(screen.queryByRole("listbox", { name: /Agents to mention/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "oi @an", type: "text" }),
      expect.anything(),
    );
    expect(createNoteMock).not.toHaveBeenCalled();
  });

  it("note without @ none continues to come out the same, without any token", () => {
    openModoNote();
    fireEvent.change(screen.getByLabelText(/Message/i), { target: { value: "cliente ligou" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    expect(createNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ conversation_id: "conv-1", body: "cliente ligou" }),
      expect.anything(),
    );
  });
});

describe("the nameless attendant's label, in one place (#3023)", () => {
  it("transfer list shows the same label — never the user_id digits", async () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ReassignDialog conversationId="conv-1" open onOpenChange={() => {}} />
      </QueryClientProvider>,
    );
    const trigger = document.getElementById("reassign-target");
    expect(trigger).not.toBeNull();
    fireEvent.click(trigger as HTMLElement);

    const list = await screen.findByRole("listbox");
    const labels = within(list)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");



    expect(labels.some((r) => r.includes("Agent 3CK9"))).toBe(true);

    for (const label of labels) {
      expect(label).not.toMatch(/sem-nome|ana-lima|ana-souza|carlos/);
    }
  });

  it("the helper is the source: registered name passes; empty, blank or null falls into the single label", () => {
    const t = (key: string) => key;
    expect(rotuloDoAtendente("Ana Lima", t)).toBe("Ana Lima");
    expect(rotuloDoAtendente(null, t)).toBe("Agent with no name");
    expect(rotuloDoAtendente(undefined, t)).toBe("Agent with no name");

    expect(rotuloDoAtendente("   ", t)).toBe("Agent with no name");

    expect(rotuloDoAtendente(null, t)).not.toMatch(/sem-nome-0004/);
  });
});
