import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

const state = vi.hoisted(() => ({
  mensagens: [] as unknown[],
  carregando: false,
  passagens: [] as unknown[],
}));

vi.mock("@/hooks/inbox/useMessagesRealtime", () => ({
  useMessagesRealtime: () => ({


    data: state.carregando ? undefined : { pages: [{ data: state.mensagens }] },
    isLoading: state.carregando,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/inbox/useConversationNotes", () => ({ useConversationNotes: () => [] }));
vi.mock("@/hooks/inbox/usePassagensDaConversa", () => ({
  useConversationHandoffs: () => state.passagens,
}));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useDeleteNote", () => ({ useDeleteNote: () => ({ mutate: vi.fn() }) }));
vi.mock("@/hooks/ai/useDebugToggle", () => ({ useDebugToggle: () => ({ enabled: false }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ role: "agent" }),
  useUser: () => ({ id: "u-1" }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useDateLocale: () => undefined }));
vi.mock("@/components/inbox/MessageBubble", () => ({ MessageBubble: () => <div /> }));
vi.mock("@/components/inbox/NoteCard", () => ({ NoteCard: () => null }));
vi.mock("@/components/inbox/PassagemCard", () => ({ ConversationHandoffCard: () => null }));

import { ChatThread } from "@/components/inbox/ChatThread";

function message(n: number): Message {
  return {
    id: `m-${n}`,
    sent_at: new Date(Date.UTC(2026, 8, 24, 12, n)).toISOString(),
    reply_to_message_id: null,
  } as unknown as Message;
}



let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

function withGeometryWire(): () => void {
  const medidos = { scrollHeight: 1028, scrollTop: 0, clientHeight: 720 };
  const originais = {
    scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
    scrollTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTop"),
    clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
  };
  for (const [property, value] of Object.entries(medidos)) {
    Object.defineProperty(HTMLElement.prototype, property, {
      configurable: true,
      get: () => value,
      set: () => {},
    });
  }
  return () => {
    for (const [property, descritor] of Object.entries(originais)) {
      if (descritor) Object.defineProperty(HTMLElement.prototype, property, descritor);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[property];
    }
  };
}


function handoff(createdIn: string): unknown {
  return {
    id: "pg-1",
    origem: "pedido_explicito",
    motivo_codigo: "requested_human",
    title: "Troca do produto",
    body: "O cliente escreveu troca de produto e a IA encerrou o assunto sem resposta.",
    notes: null,
    content: null,
    tentativas: [],
    cliente_avisado: null,
    aviso_motivo_codigo: null,
    caso_id: null,
    criado_em: createdIn,
    reconhecido_em: null,
    reconhecido_por: null,
  };
}

const rolar = vi.fn();
const original = Element.prototype.scrollIntoView;


function behaviors(): unknown[] {
  return rolar.mock.calls.map((c) => (c[0] as ScrollIntoViewOptions).behavior);
}

describe("ChatThread: anchoring to the end", () => {
  beforeEach(() => {
    qc = new QueryClient();
    rolar.mockClear();
    state.mensagens = [];
    state.carregando = false;
    state.passagens = [];
    Element.prototype.scrollIntoView = rolar;
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("opens the conversation with history going to the end WITHOUT animation", () => {
    state.mensagens = [message(1), message(2)];
    render(<ChatThread conversationId="c-1" />, { wrapper });
    expect(rolar).toHaveBeenCalledWith({ behavior: "auto", block: "end" });
    expect(behaviors()).not.toContain("smooth");
  });

  it("new message, after opening, scrolls smoothly", () => {
    state.mensagens = [message(1)];
    const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
    rolar.mockClear();
    state.mensagens = [message(1), message(2)];
    rerender(<ChatThread conversationId="c-1" />);
    expect(behaviors()).toEqual(["smooth"]);
  });

  it("conversation that opens empty: the first content that arrives is still the opening (auto)", () => {
    const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
    state.mensagens = [message(1)];
    rerender(<ChatThread conversationId="c-1" />);
    expect(behaviors()).toEqual(["auto"]);
  });

  it("switching conversations opens again snapshot", () => {
    state.mensagens = [message(1)];
    const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
    rolar.mockClear();
    rerender(<ChatThread conversationId="c-2" />);
    expect(behaviors()).toEqual(["auto"]);
  });

  it("passing card before messages: the thread ends rolled to the end", () => {
    const restoreGeometry = withGeometryWire();
    try {

      state.carregando = true;
      state.passagens = [handoff(new Date(Date.UTC(2026, 8, 24, 12, 3)).toISOString())];
      const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });

      expect(rolar).not.toHaveBeenCalled();


      state.carregando = false;
      state.mensagens = [message(1), message(2)];
      rerender(<ChatThread conversationId="c-1" />);

      expect(
        behaviors(),
        "sem a ancoragem, o fio fica no topo e 'Assumir e responder' fica abaixo da dobra",
      ).toEqual(["auto"]);
    } finally {
      restoreGeometry();
    }
  });
});
