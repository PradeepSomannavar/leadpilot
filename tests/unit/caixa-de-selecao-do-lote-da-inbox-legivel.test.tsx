import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { conversaDeExemplo } from "@/components/inbox/__fixtures__/conversa";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";
import { contrasteNoTema, tokenDaClasse } from "@/tests/setup/contraste-do-utilitario";

// A lista pergunta o canal e o automático da organização; os dois hooks são de
// react-query, e aqui não há Provider para eles.
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: false }) }));

const { ConversationList } = await import("@/components/inbox/ConversationList");
const { ConversationListItem } = await import("@/components/inbox/ConversationListItem");

const TEMAS = ["claro", "escuro"] as const;
/** Piso da WCAG 1.4.11 para o limite de um controle. */
const PISO_DO_CONTROLE = 3;

function listaFalsa() {
  return {
    data: { pages: [{ data: [conversaDeExemplo.conversation] }] },
    isPending: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  } as never;
}

/** Mede a borda da caixa contra as duas superfícies em que ela pode cair. */
function conferirBorda(caixa: HTMLElement, onde: string) {
  const borda = tokenDaClasse(caixa.className, "border");
  for (const tema of TEMAS) {
    for (const fundo of ["surface", "background"] as const) {
      expect(
        contrasteNoTema(borda, fundo, tema),
        `${onde}: ${borda} sobre ${fundo} no ${tema}`,
      ).toBeGreaterThanOrEqual(PISO_DO_CONTROLE);
    }
  }
}

afterEach(() => cleanup());

describe("caixa de seleção do lote da Inbox — a borda desmarcada passa 3:1 (#2990)", () => {
  it("a caixa de cada linha, desmarcada", () => {
    render(
      <ConversationListItem
        conversation={conversaDeExemplo.conversation}
        {...conversaDeExemplo.props}
        selecionado={false}
        onAlternarSelecao={() => undefined}
      />,
    );
    conferirBorda(
      screen.getByTestId(`selecao-em-lote-${conversaDeExemplo.conversation.id}`),
      "linha",
    );
  });

  it('o "selecionar todas" do cabeçalho, desmarcado', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ConversationList
          listQuery={listaFalsa()}
          filters={{} as ConversationsFilters}
          selectedId={null}
          onSelect={() => undefined}
          selecionados={new Set()}
          onAlternarSelecao={() => undefined}
          onSelecionarTodosVisiveis={() => undefined}
        />
      </QueryClientProvider>,
    );
    conferirBorda(screen.getByTestId("selecionar-todas-visiveis"), "cabeçalho");
  });
});
