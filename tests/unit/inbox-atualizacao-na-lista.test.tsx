import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: true }) }));

vi.mock("@/components/inbox/ConversationListItem", () => ({
  ConversationListItem: ({
    conversation,
  }: {
    conversation: {
      id: string;
      status?: string;
      last_message_preview?: string | null;
      tags?: string[];
    };
  }) => (
    <div data-testid="linha" data-conversa={conversation.id}>
      {conversation.id}|{conversation.status}|{conversation.last_message_preview}|
      {(conversation.tags ?? []).join("+")}
    </div>
  ),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({
  useRefetchDeSeguranca: () => ({
    divergencias: 0,
    ultimaDivergencia: null,
    ultimaVerificacao: null,
  }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));


const channel = vi.hoisted(() => ({
  onChange: null as null | ((payload: unknown) => void),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (cfg: { onChange: (payload: unknown) => void }) => {
    channel.onChange = cfg.onChange;
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));

const calls = vi.hoisted(
  () =>
    [] as {
      url: string;
      resolver: (answer: unknown) => void;
      recusar: (error: unknown) => void;
    }[],
);
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (url: string) =>
      new Promise((resolve, refuse) => {
        calls.push({ url, resolver: resolve, recusar: refuse });
      }),
  },
}));

import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";

const { ConversationList } = await import("@/components/inbox/ConversationList");
const { useConversationsRealtime } = await import("@/hooks/inbox/useConversationsRealtime");


function conversationLocal(id: string, extras: Record<string, unknown> = {}) {
  return {
    id,
    status: "open",
    last_message_preview: `última de ${id}`,
    tags: [],
    contacts: { id: `contato-${id}`, display_name: id, name: id, phone_number: "+5511900000000", tags: [] },
    ...extras,
  };
}

function page(rows: ReturnType<typeof conversationLocal>[]) {
  return { data: rows, meta: { has_more: false, cursor: null } };
}


const esqueleto = () => document.querySelectorAll("[data-esqueleto]").length;


function event(eventType: "INSERT" | "UPDATE" | "DELETE", row: Record<string, unknown>) {
  return {
    type: "postgres_changes",
    eventType,
    schema: "public",
    table: "conversations",
    new: row,
    old: {},
  };
}

function Screen({ filtros: filters }: { filtros: ConversationsFilters }) {
  const q = useConversationsRealtime(filters, "org-1");
  return (
    <>
      <ConversationList
        listQuery={q}
        filters={filters}
        selectedId={null}
        onSelect={() => undefined}
      />
      <div
        data-testid="estado"
        data-carregando={q.isLoading}
        data-buscando={q.isFetching}
      />
    </>
  );
}

function build(filters: ConversationsFilters) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Screen filtros={filters} />
    </QueryClientProvider>,
  );
  return qc;
}

function search(index: number) {
  const call = calls[index];
  if (!call) throw new Error(`nenhum GET na posição ${index} — a fila tem ${calls.length}`);
  return call;
}

async function deliver(index: number, rows: ReturnType<typeof conversationLocal>[]) {
  await act(async () => {
    search(index).resolver(page(rows));
  });
}


async function deliverEvent(payload: Record<string, unknown>) {
  await act(async () => {
    channel.onChange!(payload);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 300));
  });
}

const rows = () =>
  Array.from(document.querySelectorAll('[data-testid="linha"]')).map((n) => n.textContent);

beforeEach(() => {
  calls.length = 0;
  channel.onChange = null;
});
afterEach(() => cleanup());

describe("automation updates the conversation without re-searching the list (#2366)", () => {
  it("CONTROL: the first charge shows the skeleton", async () => {
    build({ status: "open" });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(esqueleto()).toBeGreaterThan(0);
  });

  it("⭐ UPDATE of conversation that is in the list: no new GET, no skeleton, updated line", async () => {
    build({ status: "open" });
    await deliver(0, [conversationLocal("c1"), conversationLocal("c2")]);
    await waitFor(() => expect(screen.getByText(/^c2\|/)).toBeInTheDocument());
    expect(calls).toHaveLength(1);
    expect(esqueleto()).toBe(0);

    await deliverEvent(
      event("UPDATE", {
        id: "c1",
        status: "open",
        last_message_preview: "atendida pela automação",
        tags: ["vip"],
      }),
    );

    expect(
      calls.length,
      "um evento de UMA conversa não pode declarar a lista inteira velha",
    ).toBe(1);
    expect(esqueleto(), "a lista não pode voltar ao skeleton").toBe(0);
    expect(rows()).toEqual([
      "c1|open|atendida pela automação|vip",
      "c2|open|última de c2|",
    ]);
    expect(screen.getByTestId("estado").dataset.buscando).toBe("false");
  });

  it("CONTROL: NEW conversation (which was not on the list) still enters — the recharge exists for it", async () => {
    build({ status: "open" });
    await deliver(0, [conversationLocal("c1")]);
    await waitFor(() => expect(screen.getByText(/^c1\|/)).toBeInTheDocument());

    await deliverEvent(event("INSERT", conversationLocal("c3")));
    await waitFor(() => expect(calls).toHaveLength(2), { timeout: 3000 });

    await deliver(1, [conversationLocal("c3"), conversationLocal("c1")]);
    await waitFor(() => expect(screen.getByText(/^c3\|/)).toBeInTheDocument());
  });

  it("conversation that LEAVES the filter actually leaves, without waiting for a search", async () => {
    build({ status: "open" });
    await deliver(0, [conversationLocal("c1"), conversationLocal("c2")]);
    await waitFor(() => expect(screen.getByText(/^c1\|/)).toBeInTheDocument());


    await deliverEvent(
      event("UPDATE", {
        id: "c1",
        status: "resolved",
        last_message_preview: "encerrada pela automação",
        tags: [],
      }),
    );

    await waitFor(() => expect(rows()).toEqual(["c2|open|última de c2|"]));
    expect(calls).toHaveLength(1);
    expect(esqueleto()).toBe(0);
  });

  it("what changes the ORDER of the list continues to ask the server (the conversation received goes up)", async () => {
    build({ status: "open" });
    await deliver(0, [conversationLocal("c1"), conversationLocal("c2")]);
    await waitFor(() => expect(screen.getByText(/^c2\|/)).toBeInTheDocument());



    await deliverEvent(
      event("UPDATE", {
        id: "c2",
        status: "open",
        last_message_at: "2026-10-31T18:00:00.000Z",
        last_message_preview: "mensagem nova",
        tags: [],
      }),
    );
    await waitFor(() => expect(calls).toHaveLength(2), { timeout: 3000 });

    await deliver(1, [conversationLocal("c2", { last_message_preview: "mensagem nova" }), conversationLocal("c1")]);
    await waitFor(() => expect(rows()[0]).toMatch(/^c2\|/));
  });

  it("burst of events from the same conversation does not multiply searches", async () => {
    build({ status: "open" });
    await deliver(0, [conversationLocal("c1")]);
    await waitFor(() => expect(screen.getByText(/^c1\|/)).toBeInTheDocument());

    for (const label of ["vip", "vip+abc", "vip+abc+xyz"]) {
      await act(async () => {
        channel.onChange!(
          event("UPDATE", {
            id: "c1",
            status: "open",
            last_message_preview: `passo ${label}`,
            tags: label.split("+"),
          }),
        );
      });
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });

    expect(calls).toHaveLength(1);
    expect(rows()).toEqual([`c1|open|passo vip+abc+xyz|vip+abc+xyz`]);
  });
});
