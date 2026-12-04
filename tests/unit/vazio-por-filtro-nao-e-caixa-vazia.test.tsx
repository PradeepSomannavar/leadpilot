import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";

import { filtrosAuxiliaresAtivos } from "@/lib/inbox/filtros-ativos";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomaticoAtivo: () => ({ data: false }),
}));
vi.mock("@/components/inbox/ConversationListItem", () => ({
  ConversationListItem: () => null,
}));
vi.mock("@/hooks/inbox/useMarcarComoExemplo", () => ({
  useMarcarComoExemplo: () => ({ alternar: () => undefined, salvando: false }),
}));

const { ConversationList } = await import("@/components/inbox/ConversationList");

function listFalse({ itens: items = [], hasNextPage = false }: { itens?: unknown[]; hasNextPage?: boolean }) {
  return {
    data: { pages: [{ data: items, meta: { has_more: hasNextPage } }] },
    isLoading: false,
    isError: false,
    hasNextPage,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  } as never;
}

function build(filters: ConversationsFilters, hasNextPage = false) {
  return render(
    <ConversationList
      listQuery={listFalse({ itens: [], hasNextPage })}
      filters={filters}
      selectedId={null}
      onSelect={() => undefined}
    />,
  );
}

afterEach(() => cleanup());

describe("what filters does the screen name", () => {
  it("the TAB doesn't come in — it's where the operator is, not something to clean", () => {
    expect(filtrosAuxiliaresAtivos({ comando: ["aguardando"] } as ConversationsFilters)).toEqual([]);
    expect(filtrosAuxiliaresAtivos({ exclude_finished: true } as ConversationsFilters)).toEqual([]);
  });

  it("the four auxiliaries enter, and only when connected", () => {
    expect(filtrosAuxiliaresAtivos({} as ConversationsFilters)).toEqual([]);
    expect(filtrosAuxiliaresAtivos({ unread: true } as ConversationsFilters)).toEqual(["Unread"]);
    expect(
      filtrosAuxiliaresAtivos({ unread: true, tag: "urgente" } as ConversationsFilters),
    ).toEqual(["Unread", "Tag"]);
  });
});

describe("the void for FILTER is not disguised as an empty box", () => {
  it("no filter and no conversation: says the box is empty", () => {
    build({} as ConversationsFilters);
    expect(screen.getByText(/No conversations here yet/i)).toBeInTheDocument();
  });

  it("WITH filter and without result: does NOT say that the box is empty, and names the filter", () => {
    build({ unread: true } as ConversationsFilters);
    expect(screen.queryByText(/No conversations here yet/i)).not.toBeInTheDocument();
    expect(screen.getByText(/No conversations with these filters/i)).toBeInTheDocument();
    expect(screen.getByText(/Unread/i)).toBeInTheDocument();
  });

  it("⭐ WITH filter, without results and with next page: 'Load more' is STILL there", () => {


    build({ unread: true } as ConversationsFilters, true);
    expect(screen.getByRole("button", { name: /Load more/i })).toBeInTheDocument();
  });

  it("CONTROL: No filter and no chat, 'Load more' is not offered", () => {

    build({} as ConversationsFilters, false);
    expect(screen.queryByRole("button", { name: /Load more/i })).not.toBeInTheDocument();
  });
});
