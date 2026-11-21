import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

const estado = vi.hoisted(() => ({
  mensagens: [] as unknown[],
  carregando: false,
  passagens: [] as unknown[],
}));

vi.mock("@/hooks/inbox/useMessagesRealtime", () => ({
  useMessagesRealtime: () => ({
    // `data: undefined` durante o carregamento é o que o `useInfiniteQuery`
    // devolve de verdade — e é o que faz o ChatThread desenhar o esqueleto.
    data: estado.carregando ? undefined : { pages: [{ data: estado.mensagens }] },
    isLoading: estado.carregando,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/inbox/useConversationNotes", () => ({ useConversationNotes: () => [] }));
vi.mock("@/hooks/inbox/usePassagensDaConversa", () => ({
  usePassagensDaConversa: () => estado.passagens,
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
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("@/components/inbox/MessageBubble", () => ({ MessageBubble: () => <div /> }));
vi.mock("@/components/inbox/NoteCard", () => ({ NoteCard: () => null }));
vi.mock("@/components/inbox/PassagemCard", () => ({ PassagemCard: () => null }));

import { ChatThread } from "@/components/inbox/ChatThread";

function mensagem(n: number): Message {
  return {
    id: `m-${n}`,
    sent_at: new Date(Date.UTC(2026, 8, 24, 12, n)).toISOString(),
    reply_to_message_id: null,
  } as unknown as Message;
}

// O ChatThread usa `useAlterarMensagem` (react-query) desde o #1626; o `wrapper`
// do RTL é mantido no `rerender`, e o cliente é um só por teste.
let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

function comGeometriaDoFio(): () => void {
  const medidos = { scrollHeight: 1028, scrollTop: 0, clientHeight: 720 };
  const originais = {
    scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
    scrollTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTop"),
    clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
  };
  for (const [propriedade, valor] of Object.entries(medidos)) {
    Object.defineProperty(HTMLElement.prototype, propriedade, {
      configurable: true,
      get: () => valor,
      set: () => {},
    });
  }
  return () => {
    for (const [propriedade, descritor] of Object.entries(originais)) {
      if (descritor) Object.defineProperty(HTMLElement.prototype, propriedade, descritor);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[propriedade];
    }
  };
}

/** Uma passagem de verdade: o cartão "por que a IA passou para você". */
function passagem(criadoEm: string): unknown {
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
    criado_em: criadoEm,
    reconhecido_em: null,
    reconhecido_por: null,
  };
}

const rolar = vi.fn();
const original = Element.prototype.scrollIntoView;

/** O `behavior` de cada chamada, em ordem. */
function comportamentos(): unknown[] {
  return rolar.mock.calls.map((c) => (c[0] as ScrollIntoViewOptions).behavior);
}

describe("ChatThread: ancoragem ao fim", () => {
  beforeEach(() => {
    qc = new QueryClient();
    rolar.mockClear();
    estado.mensagens = [];
    estado.carregando = false;
    estado.passagens = [];
    Element.prototype.scrollIntoView = rolar;
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("abre a conversa com histórico indo ao fim SEM animação", () => {
    estado.mensagens = [mensagem(1), mensagem(2)];
    render(<ChatThread conversationId="c-1" />, { wrapper });
    expect(rolar).toHaveBeenCalledWith({ behavior: "auto", block: "end" });
    expect(comportamentos()).not.toContain("smooth");
  });

  it("mensagem nova, depois da abertura, rola suave", () => {
    estado.mensagens = [mensagem(1)];
    const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
    rolar.mockClear();
    estado.mensagens = [mensagem(1), mensagem(2)];
    rerender(<ChatThread conversationId="c-1" />);
    expect(comportamentos()).toEqual(["smooth"]);
  });

  it("conversa que abre vazia: o primeiro conteúdo que chega ainda é a abertura (auto)", () => {
    const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
    estado.mensagens = [mensagem(1)];
    rerender(<ChatThread conversationId="c-1" />);
    expect(comportamentos()).toEqual(["auto"]);
  });

  it("trocar de conversa volta a abrir instantâneo", () => {
    estado.mensagens = [mensagem(1)];
    const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
    rolar.mockClear();
    rerender(<ChatThread conversationId="c-2" />);
    expect(comportamentos()).toEqual(["auto"]);
  });

  it("cartão de passagem antes das mensagens: o fio termina rolado até o fim", () => {
    const restaurarGeometria = comGeometriaDoFio();
    try {
      // 1. as passagens resolveram; a consulta de mensagens ainda está no ar.
      estado.carregando = true;
      estado.passagens = [passagem(new Date(Date.UTC(2026, 8, 24, 12, 3)).toISOString())];
      const { rerender } = render(<ChatThread conversationId="c-1" />, { wrapper });
      // O esqueleto está na tela: nenhum ref do fio existe, logo nada rolou.
      expect(rolar).not.toHaveBeenCalled();

      // 2. as mensagens chegam e o fio de verdade é montado.
      estado.carregando = false;
      estado.mensagens = [mensagem(1), mensagem(2)];
      rerender(<ChatThread conversationId="c-1" />);

      expect(
        comportamentos(),
        "sem a ancoragem, o fio fica no topo e 'Assumir e responder' fica abaixo da dobra",
      ).toEqual(["auto"]);
    } finally {
      restaurarGeometria();
    }
  });
});
