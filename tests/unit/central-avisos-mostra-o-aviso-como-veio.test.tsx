import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import { AgentInboxList } from "@/app/app/ai/inbox/_components/AgentInboxList";
import {
  useAgentInbox,
  useResolveAllInboxItems,
  useUpdateInboxItem,
  type AgentInboxItem,
} from "@/hooks/ai/useAgentInbox";

vi.mock("@/hooks/ai/useAgentInbox", () => ({
  useAgentInbox: vi.fn(),
  useUpdateInboxItem: vi.fn(),
  useResolveAllInboxItems: vi.fn(),
  useDispararAcoesParadas: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));


const TITULO = "Fulano de Tal pediu para falar com uma pessoa";
const BODY = "Motivo: pergunta sobre contrato. Cliente: Fulano de Tal (+55 11 99999-0000).";

const notice: AgentInboxItem = {
  id: "aviso-1",
  kind: "handoff",
  severity: "warn",
  title: TITULO,
  body: BODY,
  ref_kind: "conversation",
  ref_id: "conversa-1",
  status: "open",
  created_at: new Date().toISOString(),
  destination: { estado: "disponivel", href: "/app/inbox/conversa-1", rotulo: "Open conversation" },
};

const resolveAll = vi.fn();

function list(items: AgentInboxItem[] = [notice], extra: Record<string, unknown> = {}) {
  vi.mocked(useAgentInbox).mockReturnValue({
    data: { items: items, open_count: items.length },
    isLoading: false,


    podeConsultar: true,
    ...extra,
  } as unknown as ReturnType<typeof useAgentInbox>);
}

beforeEach(() => {
  vi.clearAllMocks();
  list();
  vi.mocked(useUpdateInboxItem).mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
  } as unknown as ReturnType<typeof useUpdateInboxItem>);
  vi.mocked(useResolveAllInboxItems).mockReturnValue({
    mutate: resolveAll,
    isPending: false,
  } as unknown as ReturnType<typeof useResolveAllInboxItems>);
});

describe("Notice center: the data comes out as it came", () => {
  it("title and body of the notice reach the eye WITHOUT going through the translator", () => {
    render(<AgentInboxList canResolve />);

    expect(screen.getByText(TITULO)).toBeVisible();
    expect(screen.getByText(BODY)).toBeVisible();
    expect(
      screen.queryByText(`ES:${TITULO}`),
      "o título do aviso foi pelo dicionário: quem lê em espanhol deixa de ver o que foi gravado",
    ).toBeNull();
    expect(screen.queryByText(`ES:${BODY}`)).toBeNull();
  });

  it("what is OURS continues to be translated — the “don’t do X” pair", () => {


    render(<AgentInboxList canResolve />);

    expect(screen.getByText("attention"), "severity").toBeVisible();
    expect(
      screen.getByText(/^The assistant handed a conversation off to a human/),
      "kind label",
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open conversation" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Mark resolved" })).toBeVisible();
  });
});

describe("Notice Center: resolve them all at once", () => {
  it("the button appears in the Open tab for those who can resolve it and triggers a single call", () => {
    render(<AgentInboxList canResolve />);

    fireEvent.click(screen.getByRole("button", { name: "Mark all resolved" }));
    expect(resolveAll).toHaveBeenCalledOnce();
  });

  it("those who cannot solve it do not receive the batch button", () => {
    render(<AgentInboxList canResolve={false} />);
    expect(screen.queryByRole("button", { name: "Mark all resolved" })).toBeNull();
  });

  it("without open notice there is no batch to resolve", () => {
    list([]);
    render(<AgentInboxList canResolve />);
    expect(screen.queryByRole("button", { name: "Mark all resolved" })).toBeNull();
  });

  it("in the Solved tab, the button disappears — it closes open items, does not reopen anything", () => {
    render(<AgentInboxList canResolve />);

    const tab = screen.getByRole("tab", { name: "Resolved" });
    fireEvent.mouseDown(tab);
    fireEvent.focus(tab);
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: "Mark all resolved" })).toBeNull();
  });

  it("batch that fails leaves a trace on the screen and does not state that anything has closed", () => {
    vi.mocked(useResolveAllInboxItems).mockReturnValue({
      mutate: resolveAll,
      isPending: false,
      isError: true,
    } as unknown as ReturnType<typeof useResolveAllInboxItems>);
    render(<AgentInboxList canResolve />);

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't resolve all notifications.");
    expect(screen.getByText(TITULO), "a lista some junto com o erro").toBeVisible();
  });
});
