import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { exampleConversation } from "@/components/inbox/__fixtures__/conversation";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn().mockResolvedValue({ data: { id: "conv-1", usable_for_rag: true } }),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));


vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomationEnabled: () => ({ data: false }),
}));

const { ConversationList } = await import("@/components/inbox/ConversationList");
const { ConversationListItem } = await import("@/components/inbox/ConversationListItem");

const ROUTE = `/api/v1/conversations/${exampleConversation.conversation.id}/usable-for-rag`;

const LABEL_MARK = "Use as an example for the AI";
const LABEL_UNCHECK = "Stop using as an example";

function withExemplo(usable: boolean): ConversationWithContact {
  return { ...exampleConversation.conversation, usable_for_rag: usable };
}


function buildRow(conversation: ConversationWithContact) {
  return render(
    <ConversationListItem
      {...exampleConversation.props}
      conversation={conversation}
      onAlternarExemplo={() => undefined}
    />,
  );
}

function buildList(conversation: ConversationWithContact, canMarkExemplo = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const listQuery = {
    data: { pages: [{ data: [conversation], meta: { has_more: false } }] },
    isPending: false,
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  } as never;
  return render(
    <QueryClientProvider client={client}>
      <ConversationList
        listQuery={listQuery}
        filters={{} as ConversationsFilters}
        selectedId={null}
        onSelect={() => undefined}
        podeMarcarExemplo={canMarkExemplo}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the click arrives on the usable-for-rag route (#3006)", () => {
  it("mark sends POST .../usable-for-rag with enabled true", async () => {
    const user = userEvent.setup();
    buildList(withExemplo(false));

    await user.click(screen.getByRole("button", { name: LABEL_MARK }));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    expect(apiClient.post).toHaveBeenCalledWith(ROUTE, { enabled: true });
  });

  it("unchecking sends POST .../usable-for-rag with enabled false", async () => {
    const user = userEvent.setup();
    buildList(withExemplo(true));

    await user.click(screen.getByRole("button", { name: LABEL_UNCHECK }));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    expect(apiClient.post).toHaveBeenCalledWith(ROUTE, { enabled: false });
  });

  it("CONTROL: no click, no call goes out — the button doesn't fire on its own", async () => {
    buildList(withExemplo(false));
    expect(screen.getByRole("button", { name: LABEL_MARK })).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});

describe("the stamp of the marked conversation (#3006)", () => {
  it("marked shows the seal", () => {
    buildRow(withExemplo(true));
    const badge = screen.getByTestId("selo-exemplo-ia");
    expect(badge).toHaveTextContent("AI example");
  });

  it("unmarked shows no stamp", () => {
    buildRow(withExemplo(false));
    expect(screen.queryByTestId("selo-exemplo-ia")).toBeNull();
  });

  it("the control tells you what will happen: mark when you are out, deselect when you are in", () => {
    const { unmount } = buildRow(withExemplo(false));
    expect(screen.getByRole("button", { name: LABEL_MARK })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    unmount();

    buildRow(withExemplo(true));
    expect(screen.getByRole("button", { name: LABEL_UNCHECK })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

describe("the line without the action remains the line before (#3006)", () => {
  it("without `onAlternarExemplo` there is no control or seal", () => {
    render(
      <ConversationListItem
        {...exampleConversation.props}
        conversation={withExemplo(true)}
      />,
    );
    expect(screen.queryByTestId(`exemplo-ia-${exampleConversation.conversation.id}`)).toBeNull();
    expect(screen.queryByRole("button", { name: LABEL_UNCHECK })).toBeNull();
  });
});

describe("those who only read it see the seal and do not control it (#3006)", () => {
  it("without `podeMarcarExemplo` the list does not mount the button, and the seal continues", () => {
    buildList(withExemplo(true), false);
    expect(screen.queryByTestId(`exemplo-ia-${exampleConversation.conversation.id}`)).toBeNull();
    expect(screen.getByTestId("selo-exemplo-ia")).toHaveTextContent("AI example");
  });
});
