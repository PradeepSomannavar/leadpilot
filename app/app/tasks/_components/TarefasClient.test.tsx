import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TarefasClient } from "./TarefasClient";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useUser: () => ({ id: "u-eu" }) }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ isSuccess: true, data: [] }),
}));

const fetchEspiao = vi.fn(
  async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify({ data: { tasks: [] } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
);

beforeAll(() => {
  // jsdom não implementa captura de ponteiro — mesmo remédio dos outros testes
  // que abrem um Select do Radix.
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  fetchEspiao.mockClear();
  vi.stubGlobal("fetch", fetchEspiao);
});
afterEach(() => vi.unstubAllGlobals());

const FUNIS = [
  { id: "f-vendas", name: "Sales" },
  { id: "f-posvenda", name: "Pós-venda" },
];

function renderTela(minhasDeInicio: boolean, funis?: Array<{ id: string; name: string }>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TarefasClient podeEditar minhasDeInicio={minhasDeInicio} funis={funis} />
    </QueryClientProvider>,
  );
}

const urls = () => fetchEspiao.mock.calls.map(([url]) => String(url));
const corposDosPosts = () =>
  fetchEspiao.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init!.body)) as Record<string, unknown>);

describe("TarefasClient — Responsável selector", () => {
  it("⭐ opened from a reminder, the query carries assigned_to=me and the selector shows 'Minhas'", async () => {
    renderTela(true);

    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(urls()[0]).toContain("assigned_to=me");
    expect(screen.getByRole("combobox", { name: "Owner" }).textContent).toContain("Mine");
  });

  it("choosing 'Todos' removes the filter from the next query", async () => {
    renderTela(true);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("combobox", { name: "Owner" }));
    await userEvent.click(await screen.findByRole("option", { name: "All" }));

    await waitFor(() => expect(urls().at(-1)).not.toContain("assigned_to"));
    expect(urls().at(-1)).toContain("aberto=true");
  });

  it("opened from the menu, shows all tasks", async () => {
    renderTela(false);

    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(urls()[0]).not.toContain("assigned_to");
  });
});

describe("TarefasClient — Funil selector", () => {
  it("⭐ choosing a pipeline sends pipeline_id in the query; 'Todos os funis' removes the filter", async () => {
    renderTela(false, FUNIS);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(urls()[0]).not.toContain("pipeline_id");

    await userEvent.click(screen.getByRole("combobox", { name: "Pipeline" }));
    await userEvent.click(await screen.findByRole("option", { name: "Pós-venda" }));
    await waitFor(() => expect(urls().at(-1)).toContain("pipeline_id=f-posvenda"));
    expect(urls().at(-1)).toContain("aberto=true");

    await userEvent.click(screen.getByRole("combobox", { name: "Pipeline" }));
    await userEvent.click(await screen.findByRole("option", { name: "All pipelines" }));
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Pipeline" }).textContent).toContain("All pipelines"),
    );
    expect(urls().filter((u) => u.includes("pipeline_id"))).toHaveLength(1);
  });

  it("combines with the assignee: 'Minhas' and pipeline go into the same query", async () => {
    renderTela(true, FUNIS);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("combobox", { name: "Pipeline" }));
    await userEvent.click(await screen.findByRole("option", { name: "Sales" }));
    await waitFor(() => expect(urls().at(-1)).toContain("pipeline_id=f-vendas"));
    expect(urls().at(-1)).toContain("assigned_to=me");
  });

  it("with one pipeline or none, the selector is absent — there is nothing to choose", async () => {
    const { unmount } = renderTela(false, [FUNIS[0]!]);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(screen.queryByRole("combobox", { name: "Pipeline" })).toBeNull();
    unmount();

    renderTela(false);
    expect(screen.queryByRole("combobox", { name: "Pipeline" })).toBeNull();
  });
});

describe("TarefasClient — create from 'Minhas'", () => {
  async function criaSemTocarNoResponsavel() {
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    await userEvent.type(screen.getByLabelText("What needs to be done"), "Call back");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(corposDosPosts()).toHaveLength(1));
    return corposDosPosts()[0]!;
  }

  it("⭐ with 'Minhas' enabled, a new task is assigned to me — otherwise it disappears from the visible list", async () => {
    renderTela(true);
    expect(await criaSemTocarNoResponsavel()).toMatchObject({ assigned_to: "u-eu" });
  });

  it("with 'Todos', a new task still starts unassigned", async () => {
    renderTela(false);
    expect(await criaSemTocarNoResponsavel()).toMatchObject({ assigned_to: null });
  });
});

describe("TarefasClient — the calendar does not trap mobile users", () => {
  it("in calendar mode, the list stays mounted below md and the calendar applies only from md upward", async () => {
    renderTela(false);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Calendar" }));

    // O jsdom não aplica media query: o que se prova aqui é a REGRA de CSS, a
    // mesma `md` que esconde o seletor. A largura real é do e2e.
    const lista = await screen.findByTestId("tarefas-lista");
    expect(lista.className).toContain("md:hidden");
    const calendario = screen.getByTestId("tarefas-calendario");
    expect(calendario.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(calendario.className).toContain("md:block");
  });
});

describe("TarefasClient — the board does not trap mobile users either", () => {
  it("in board mode, the list stays mounted below md and the board applies only from md upward", async () => {
    renderTela(false);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Board" }));

    const lista = await screen.findByTestId("tarefas-lista");
    expect(lista.className).toContain("md:hidden");
    const quadro = screen.getByTestId("tarefas-quadro-wrap");
    expect(quadro.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(quadro.className).toContain("md:block");
  });

  it("the board makes its OWN query with its own limit — not the 500-row list", async () => {
    renderTela(false);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Board" }));

    await waitFor(() =>
      expect(urls().some((u) => u.includes("limite=200"))).toBe(true),
    );
  });
});
