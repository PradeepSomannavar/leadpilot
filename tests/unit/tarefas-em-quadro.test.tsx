import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SituacaoDaTarefa, Tarefa } from "@/lib/tarefas/tipos";

const dnd = vi.hoisted(() => ({
  onDragEnd: null as ((r: unknown) => void) | null,
  semArrasto: new Map<string, boolean>(),
  colunasSemSoltar: new Map<string, boolean>(),
}));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({
    onDragEnd,
    children,
  }: {
    onDragEnd: (r: unknown) => void;
    children: ReactNode;
  }) => {
    dnd.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Droppable: ({ droppableId, isDropDisabled, children }: any) => {
    dnd.colunasSemSoltar.set(droppableId, Boolean(isDropDisabled));
    return children(
      { innerRef: () => {}, droppableProps: {}, placeholder: null },
      { isDraggingOver: false },
    );
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Draggable: ({ draggableId, isDragDisabled, children }: any) => {
    dnd.semArrasto.set(draggableId, Boolean(isDragDisabled));
    return children(
      { innerRef: () => {}, draggableProps: {}, dragHandleProps: {} },
      { isDragging: false },
    );
  },
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useUser: () => ({ id: "u-eu" }) }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ isSuccess: true, data: [] }),
}));

import { TarefasClient } from "@/app/app/tasks/_components/TarefasClient";

const LIMIT_BOARD = 200;

function task(over: Partial<Tarefa> & Pick<Tarefa, "id">): Tarefa {
  return {
    organization_id: "org-1",
    title: `Tarefa ${over.id}`,
    description: null,
    due_date: null,
    priority: "medium",
    status: "pending",
    lead_id: null,
    contact_id: null,
    demanda_id: null,
    assigned_to: null,
    created_by: null,
    created_at: "2026-11-01T10:00:00.000Z",
    updated_at: "2026-11-01T10:00:00.000Z",
    ...over,
  } as Tarefa;
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });


let ofList: Tarefa[] = [];
let doBoard: Tarefa[] = [];


let postergarPatch = false;
let releasePatch: (() => void) | null = null;

let otherTabWrote: SituacaoDaTarefa | null = null;

const idOfUrl = (url: string) => String(url).split("/").at(-1) ?? "";

const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === "PATCH") {
    const body = JSON.parse(String(init.body)) as { status?: SituacaoDaTarefa };
    const applies = () => {


      const efetiva = otherTabWrote ?? body.status;
      if (efetiva) {
        doBoard = doBoard.map((t) => (t.id === idOfUrl(url) ? { ...t, status: efetiva } : t));
        ofList = ofList.map((t) => (t.id === idOfUrl(url) ? { ...t, status: efetiva } : t));
      }
      return json({ data: { task: { ...task({ id: idOfUrl(url) }), ...body } } });
    };
    if (postergarPatch) {
      return new Promise<Response>((response) => {
        releasePatch = () => response(applies());
      });
    }
    return applies();
  }
  const u = String(url);
  return json({ data: { tasks: u.includes(`limite=${LIMIT_BOARD}`) ? doBoard : ofList } });
});

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  dnd.onDragEnd = null;
  dnd.semArrasto.clear();
  dnd.colunasSemSoltar.clear();
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  postergarPatch = false;
  releasePatch = null;
  otherTabWrote = null;
  ofList = [
    task({ id: "t-1" }),
    task({ id: "t-2", status: "in_progress" }),
    task({ id: "t-3", status: "done" }),
    task({ id: "t-4", status: "cancelled" }),
  ];
  doBoard = [...ofList];
});

afterEach(() => vi.unstubAllGlobals());

function renderScreen(canEdit = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TarefasClient podeEditar={canEdit} />
    </QueryClientProvider>,
  );
}

async function openBoard(canEdit = true) {
  renderScreen(canEdit);
  await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
  await userEvent.click(screen.getByRole("button", { name: "Board" }));
  const board = await screen.findByTestId("tarefas-quadro");
  await waitFor(() => expect(dnd.onDragEnd).not.toBeNull());
  return board;
}

async function drag(origin: SituacaoDaTarefa, destination: string, id = "t-1") {
  await waitFor(() => expect(dnd.onDragEnd).not.toBeNull());
  await act(async () => {
    dnd.onDragEnd?.({
      draggableId: id,
      source: { droppableId: origin, index: 0 },
      destination: { droppableId: destination, index: 0 },
      reason: "DROP",
      type: "DEFAULT",
      mode: "FLUID",
    });
  });
}

const urls = () => fetchSpy.mock.calls.map(([url]) => String(url));
const patches = () =>
  fetchSpy.mock.calls.filter(([, init]) => init?.method === "PATCH") as Array<
    [string, RequestInit]
  >;

describe("Tasks — board view", () => {
  it("⭐ the screen offers the third view, next to List and Calendar", async () => {
    renderScreen();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    expect(screen.getByRole("button", { name: "List" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Calendar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Board" })).toBeTruthy();
  });

  it("the table shows one column per situation, with each task in its", async () => {
    const board = await openBoard();

    expect(within(board).getByTestId("tarefas-coluna-pending")).toBeTruthy();
    expect(within(board).getByTestId("tarefas-coluna-in_progress")).toBeTruthy();
    expect(within(board).getByTestId("tarefas-coluna-done")).toBeTruthy();
    expect(within(board).getByTestId("tarefas-coluna-cancelled")).toBeTruthy();

    expect(
      within(within(board).getByTestId("tarefas-coluna-pending")).getByTestId(
        "tarefa-no-quadro-t-1",
      ),
    ).toBeTruthy();
    expect(
      within(within(board).getByTestId("tarefas-coluna-in_progress")).getByTestId(
        "tarefa-no-quadro-t-2",
      ),
    ).toBeTruthy();
    expect(
      within(within(board).getByTestId("tarefas-coluna-done")).getByTestId("tarefa-no-quadro-t-3"),
    ).toBeTruthy();
  });

  it("⭐ dragging the card records the new situation — and ONLY it", async () => {
    doBoard = [task({ id: "t-1", status: "pending", title: "Call back" })];
    await openBoard();

    await drag("pending", "in_progress");

    await waitFor(() => expect(patches()).toHaveLength(1));
    const [url, init] = patches()[0]!;
    expect(url).toBe("/api/v1/tasks/t-1");
    expect(JSON.parse(String(init.body))).toEqual({ status: "in_progress" });
  });

  it("the task that changes columns does not disappear while the server responds", async () => {
    doBoard = [task({ id: "t-1", status: "pending" })];
    postergarPatch = true;
    await openBoard();

    await drag("pending", "done");



    expect(
      within(screen.getByTestId("tarefas-coluna-done")).getByTestId("tarefa-no-quadro-t-1"),
    ).toBeTruthy();

    await act(async () => {
      releasePatch?.();
    });
    await waitFor(() => expect(patches()).toHaveLength(1));
  });

  it("⭐ two tabs on the same task: the last one written wins, and the screen shows the one on the server", async () => {
    doBoard = [task({ id: "t-1", status: "pending" })];
    postergarPatch = true;

    otherTabWrote = "cancelled";
    await openBoard();

    await drag("pending", "done");
    await act(async () => {
      releasePatch?.();
    });



    await waitFor(() =>
      expect(
        within(screen.getByTestId("tarefas-coluna-cancelled")).getByTestId("tarefa-no-quadro-t-1"),
      ).toBeTruthy(),
    );
    expect(
      within(screen.getByTestId("tarefas-coluna-done")).queryByTestId("tarefa-no-quadro-t-1"),
    ).toBeNull();
  });

  it("⭐ task with unknown status does not disappear: it falls into the appropriate column", async () => {
    doBoard = [
      task({ id: "t-1" }),
      { ...task({ id: "t-9" }), status: "em_revisao" as SituacaoDaTarefa },
    ];
    const board = await openBoard();

    const withoutStatus = within(board).getByTestId("tarefas-coluna-sem_situacao");
    expect(within(withoutStatus).getByTestId("tarefa-no-quadro-t-9")).toBeTruthy();


    expect(within(board).getByTestId("tarefas-coluna-pending")).toBeTruthy();
  });

  it("⭐ the frame requires LIMITED charging — not the entire base", async () => {
    renderScreen();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const before = urls().length;

    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    await screen.findByTestId("tarefas-quadro");

    const after = urls().slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]).toContain(`limite=${LIMIT_BOARD}`);
    expect(after[0]).not.toContain("aberto=");
    expect(after[0]).not.toContain("status=");
  });

  it("when the response reaches the limit, the screen warns that it is cut off", async () => {
    doBoard = Array.from({ length: LIMIT_BOARD }, (_, i) => task({ id: `t-${i}` }));
    await openBoard();

    expect(
      screen.getByText(
        "Only the first tasks show up here — use the filters to see the rest.",
      ),
    ).toBeTruthy();
  });

  it("with few tasks there is no cut-off notice", async () => {
    await openBoard();

    expect(
      screen.queryByText(
        "Only the first tasks show up here — use the filters to see the rest.",
      ),
    ).toBeNull();
  });

  it("⭐ those who only read don't drag — the card is born without the gesture", async () => {
    await openBoard(false);

    expect(dnd.semArrasto.get("t-1")).toBe(true);
    expect(dnd.colunasSemSoltar.get("pending")).toBe(true);


    await drag("pending", "done");
    expect(patches()).toHaveLength(0);
  });

  it("who can edit drag", async () => {
    await openBoard(true);

    expect(dnd.semArrasto.get("t-1")).toBe(false);
    expect(dnd.colunasSemSoltar.get("pending")).toBe(false);
  });

  it("the situation filter does not appear on the board: the columns ARE the situations", async () => {
    renderScreen();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(screen.getByRole("combobox", { name: "Status" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull());
  });
});

describe("Tasks — List and Calendar remain as they were", () => {
  it("⭐ the screen opens to the List, and returning from the Board returns the List", async () => {
    renderScreen();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    const list = await screen.findByTestId("tarefas-lista");
    expect(list.className).not.toContain("md:hidden");

    expect(urls().every((u) => !u.includes(`limite=${LIMIT_BOARD}`))).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    await screen.findByTestId("tarefas-quadro");

    await userEvent.click(screen.getByRole("button", { name: "List" }));
    await waitFor(() =>
      expect(screen.getByTestId("tarefas-lista").className).not.toContain("md:hidden"),
    );
    expect(screen.queryByTestId("tarefas-quadro")).toBeNull();
  });

  it("the calendar keeps opening by your button", async () => {
    renderScreen();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("button", { name: "Calendar" }));
    const calendar = await screen.findByTestId("tarefas-calendario");
    expect(calendar.className).toContain("md:block");
    expect(screen.getByTestId("tarefas-lista").className).toContain("md:hidden");
  });
});
describe("Tasks — board follows server after moving", () => {
  it("the task that RETURN to the original situation is not stuck in the old column", async () => {
    doBoard = [task({ id: "t-1", status: "pending" }), task({ id: "t-2", status: "pending" })];
    await openBoard();

    await drag("pending", "done", "t-1");
    await waitFor(() =>
      expect(within(screen.getByTestId("tarefas-coluna-done")).getByTestId("tarefa-no-quadro-t-1")).toBeTruthy(),
    );


    doBoard = doBoard.map((t) => (t.id === "t-1" ? { ...t, status: "pending" } : t));

    await drag("pending", "in_progress", "t-2");
    await waitFor(() =>
      expect(within(screen.getByTestId("tarefas-coluna-in_progress")).getByTestId("tarefa-no-quadro-t-2")).toBeTruthy(),
    );
    await waitFor(() => expect(fetchSpy.mock.calls.filter(([u, i]) => !i && String(u).includes("limite=200")).length).toBeGreaterThanOrEqual(3));

    expect(within(screen.getByTestId("tarefas-coluna-pending")).queryByTestId("tarefa-no-quadro-t-1")).not.toBeNull();
  });
});
