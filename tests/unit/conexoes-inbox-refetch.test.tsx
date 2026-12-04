import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: true }) }));
vi.mock("@/components/inbox/ConversationListItem", () => ({
  ConversationListItem: ({ conversation }: { conversation: { id: string } }) => (
    <div data-testid="linha">{conversation.id}</div>
  ),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({
  useRefetchDeSeguranca: () => ({
    divergencias: 0,
    ultimaDivergencia: null,
    ultimaVerificacao: null,
  }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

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

const { ConversationList } = await import("@/components/inbox/ConversationList");
const { useConversationsRealtime } = await import("@/hooks/inbox/useConversationsRealtime");
type ConversationsFilters = import("@/hooks/inbox/useConversationsRealtime").ConversationsFilters;


function page(ids: string[]) {
  return {
    data: ids.map((id) => ({ id })),
    meta: { has_more: false, cursor: null },
  };
}


function esqueleto(): number {
  return document.querySelectorAll("[data-esqueleto]").length;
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
        data-erro={q.isError}
      />
      <button onClick={() => void q.refetch()}>recarregar</button>
    </>
  );
}

function build(filters: ConversationsFilters) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (f: ConversationsFilters) => (
    <QueryClientProvider client={qc}>
      <Screen filtros={f} />
    </QueryClientProvider>
  );
  const utils = render(tree(filters));
  return { qc, ...utils, pintar: (f: ConversationsFilters) => utils.rerender(tree(f)) };
}


function search(index: number) {
  const call = calls[index];
  if (!call) {
    throw new Error(`nenhum GET na posição ${index} — a fila tem ${calls.length}`);
  }
  return call;
}

async function deliver(index: number, ids: string[]) {
  const call = search(index);
  await act(async () => {
    call.resolver(page(ids));
  });
}

async function fail(index: number) {
  const call = search(index);
  await act(async () => {
    call.recusar(new Error("rede fora"));
  });
}

function state() {
  return screen.getByTestId("estado").dataset;
}

beforeEach(() => {
  calls.length = 0;
});
afterEach(() => cleanup());

describe("the inbox list does not return to the skeleton in a refetch (#2366)", () => {
  it("first load: SHOWS the skeleton — this is the only time it says anything", async () => {
    build({ comando: ["aguardando"] });
    await waitFor(() => expect(calls).toHaveLength(1));

    expect(state().carregando).toBe("true");
    expect(esqueleto()).toBeGreaterThan(0);
    expect(screen.queryByTestId("linha")).not.toBeInTheDocument();
  });

  it("⭐ key exchange (automatic-active responds) keeps the previous list on the screen", async () => {
    const { pintar } = build({ comando: ["aguardando"] });
    await deliver(0, ["c1", "c2"]);
    await waitFor(() => expect(screen.getByText("c1")).toBeInTheDocument());
    expect(esqueleto()).toBe(0);



    pintar({ comando: ["aguardando", "automatico"] });
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(screen.getByText("c1")).toBeInTheDocument();
    expect(screen.getByText("c2")).toBeInTheDocument();
    expect(esqueleto(), "a lista não pode cair no skeleton enquanto a chave nova responde").toBe(0);
    expect(state().buscando).toBe("true");


    await deliver(1, ["c1", "c2", "c3"]);
    await waitFor(() => expect(screen.getByText("c3")).toBeInTheDocument());
    expect(screen.getByText("c1")).toBeInTheDocument();
    expect(esqueleto()).toBe(0);
  });

  it("in-flight refetch on the SAME key: the previous list is visible until the response arrives", async () => {
    const { qc } = build({ comando: ["aguardando"] });
    await deliver(0, ["c1"]);
    await waitFor(() => expect(screen.getByText("c1")).toBeInTheDocument());

    await act(async () => {
      void qc.refetchQueries({ queryKey: ["conversations"] });
    });
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(screen.getByText("c1")).toBeInTheDocument();
    expect(esqueleto()).toBe(0);

    await deliver(1, ["c1", "c2"]);
    await waitFor(() => expect(screen.getByText("c2")).toBeInTheDocument());
    expect(esqueleto()).toBe(0);
  });

  it("⭐ refetch that FAILS with data on the screen: the list is preserved, the error does not replace it", async () => {
    build({ comando: ["aguardando"] });
    await deliver(0, ["c1", "c2"]);
    await waitFor(() => expect(screen.getByText("c1")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "recarregar" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    await fail(1);



    await waitFor(() => expect(state().erro).toBe("true"));

    expect(screen.getByText("c1")).toBeInTheDocument();
    expect(screen.getByText("c2")).toBeInTheDocument();
    expect(screen.queryByText(/Erro ao carregar conversas/)).not.toBeInTheDocument();
    expect(esqueleto()).toBe(0);
  });

  it("refetch without anything new: the screen does not change — neither skeleton nor empty list", async () => {
    const { qc } = build({ comando: ["aguardando"] });
    await deliver(0, ["c1", "c2"]);
    await waitFor(() => expect(screen.getByText("c1")).toBeInTheDocument());

    await act(async () => {
      void qc.refetchQueries({ queryKey: ["conversations"] });
    });
    await waitFor(() => expect(calls).toHaveLength(2));

    await deliver(1, ["c1", "c2"]);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("c1")).toBeInTheDocument();
    expect(screen.getByText("c2")).toBeInTheDocument();
    expect(screen.queryByText(/Sem conversas por aqui/)).not.toBeInTheDocument();
    expect(esqueleto()).toBe(0);
    expect(state().carregando).toBe("false");
  });
});

describe("switching tabs or searching DOES NOT reuse the previous list (#2366)", () => {
  it("All → Fila: while the Fila loads, the skeleton returns and the All lines exit", async () => {
    const { pintar } = build({});
    await deliver(0, ["todas-1", "todas-2"]);
    await waitFor(() => expect(screen.getByText("todas-1")).toBeInTheDocument());

    pintar({ comando: ["aguardando"] });
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(screen.queryByText("todas-1"), "linha da aba anterior na aba nova").not.toBeInTheDocument();
    expect(esqueleto()).toBeGreaterThan(0);

    await deliver(1, ["fila-1"]);
    await waitFor(() => expect(screen.getByText("fila-1")).toBeInTheDocument());
    expect(screen.queryByText("todas-1")).not.toBeInTheDocument();
  });

  it("new search INSIDE the Queue: the result of the previous search does not remain on the screen", async () => {


    const { pintar } = build({ comando: ["aguardando"], search: "maria" });
    await deliver(0, ["maria-1"]);
    await waitFor(() => expect(screen.getByText("maria-1")).toBeInTheDocument());

    pintar({ comando: ["aguardando"], search: "joao" });
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(screen.queryByText("maria-1"), "resultado da busca anterior").not.toBeInTheDocument();
    expect(esqueleto()).toBeGreaterThan(0);
  });
});
