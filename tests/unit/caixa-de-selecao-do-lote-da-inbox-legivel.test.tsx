import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { exampleConversation } from "@/components/inbox/__fixtures__/conversa";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";
import { contrasteNoTema, tokenDaClasse } from "@/tests/setup/contraste-do-utilitario";



vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomationEnabled: () => ({ data: false }) }));

const { ConversationList } = await import("@/components/inbox/ConversationList");
const { ConversationListItem } = await import("@/components/inbox/ConversationListItem");

const TOPICS = ["claro", "escuro"] as const;

const FLOOR_OF_CONTROL = 3;

function listFalse() {
  return {
    data: { pages: [{ data: [exampleConversation.conversation] }] },
    isPending: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  } as never;
}


function checkBorder(box: HTMLElement, where: string) {
  const border = tokenDaClasse(box.className, "border");
  for (const theme of TOPICS) {
    for (const background of ["surface", "background"] as const) {
      expect(
        contrasteNoTema(border, background, theme),
        `${where}: ${border} sobre ${background} no ${theme}`,
      ).toBeGreaterThanOrEqual(FLOOR_OF_CONTROL);
    }
  }
}

afterEach(() => cleanup());

describe("Inbox batch checkbox — unchecked border goes 3:1 (#2990)", () => {
  it("the box for each line, unchecked", () => {
    render(
      <ConversationListItem
        conversation={exampleConversation.conversation}
        {...exampleConversation.props}
        selecionado={false}
        onAlternarSelecao={() => undefined}
      />,
    );
    checkBorder(
      screen.getByTestId(`selecao-em-lote-${exampleConversation.conversation.id}`),
      "linha",
    );
  });

  it('the "select all" header, unchecked', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ConversationList
          listQuery={listFalse()}
          filters={{} as ConversationsFilters}
          selectedId={null}
          onSelect={() => undefined}
          selecionados={new Set()}
          onAlternarSelecao={() => undefined}
          onSelecionarTodosVisiveis={() => undefined}
        />
      </QueryClientProvider>,
    );
    checkBorder(screen.getByTestId("selecionar-todas-visiveis"), "cabeçalho");
  });
});
