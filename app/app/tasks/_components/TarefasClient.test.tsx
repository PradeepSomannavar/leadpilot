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

describe("TarefasClient — seletor Responsável", () => {
  it("⭐ aberta pelo lembrete, a busca leva assigned_to=me e o seletor mostra 'Minhas'", async () => {
    renderTela(true);

    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(urls()[0]).toContain("assigned_to=me");
    expect(screen.getByRole("combobox", { name: "Owner" }).textContent).toContain("Mine");
  });

  it("escolher 'Todos' faz a próxima busca sair sem o filtro", async () => {
    renderTela(true);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("combobox", { name: "Owner" }));
    await userEvent.click(await screen.findByRole("option", { name: "All" }));

    await waitFor(() => expect(urls().at(-1)).not.toContain("assigned_to"));
    expect(urls().at(-1)).toContain("aberto=true");
  });

  it("aberta pelo menu, mostra todas", async () => {
    renderTela(false);

    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(urls()[0]).not.toContain("assigned_to");
  });
});

describe("TarefasClient — seletor Funil", () => {
  it("⭐ escolher um funil faz a busca sair com pipeline_id; 'Todos os funis' tira o filtro", async () => {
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

  it("combina com o responsável: 'Minhas' + funil saem na mesma busca", async () => {
    renderTela(true, FUNIS);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("combobox", { name: "Pipeline" }));
    await userEvent.click(await screen.findByRole("option", { name: "Sales" }));
    await waitFor(() => expect(urls().at(-1)).toContain("pipeline_id=f-vendas"));
    expect(urls().at(-1)).toContain("assigned_to=me");
  });

  it("com um funil só (ou nenhum) o seletor não aparece — não há o que escolher", async () => {
    const { unmount } = renderTela(false, [FUNIS[0]!]);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    expect(screen.queryByRole("combobox", { name: "Pipeline" })).toBeNull();
    unmount();

    renderTela(false);
    expect(screen.queryByRole("combobox", { name: "Pipeline" })).toBeNull();
  });
});

describe("TarefasClient — criar a partir de 'Minhas'", () => {
  async function criaSemTocarNoResponsavel() {
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    await userEvent.type(screen.getByLabelText("What needs to be done"), "Call back");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(corposDosPosts()).toHaveLength(1));
    return corposDosPosts()[0]!;
  }

  it("⭐ com 'Minhas' ligado, a tarefa nova nasce minha — senão some da lista que a pessoa vê", async () => {
    renderTela(true);
    expect(await criaSemTocarNoResponsavel()).toMatchObject({ assigned_to: "u-eu" });
  });

  it("com 'Todos', a tarefa nova segue nascendo sem responsável", async () => {
    renderTela(false);
    expect(await criaSemTocarNoResponsavel()).toMatchObject({ assigned_to: null });
  });
});

describe("TarefasClient — o calendário não prende o celular", () => {
  it("no modo calendário, a lista continua montada para abaixo de md e o calendário só vale de md para cima", async () => {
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

describe("TarefasClient — o quadro também não prende o celular", () => {
  it("no modo quadro, a lista continua montada para abaixo de md e o quadro só vale de md para cima", async () => {
    renderTela(false);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Board" }));

    const lista = await screen.findByTestId("tarefas-lista");
    expect(lista.className).toContain("md:hidden");
    const quadro = screen.getByTestId("tarefas-quadro-wrap");
    expect(quadro.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(quadro.className).toContain("md:block");
  });

  it("o quadro faz a SUA consulta, com teto próprio — não a lista de 500 linhas", async () => {
    renderTela(false);
    await waitFor(() => expect(fetchEspiao).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Board" }));

    await waitFor(() =>
      expect(urls().some((u) => u.includes("limite=200"))).toBe(true),
    );
  });
});
