import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PipelinePageClient } from "./_client";
import type { Pipeline, Stage } from "@/lib/kanban/types";

const { useLeadsPaginados } = vi.hoisted(() => ({ useLeadsPaginados: vi.fn() }));

// Polyfills que o Radix Select exige e o jsdom não tem (mesmo padrão de
// components/kanban/MoveToOtherPipelineDialog.test.tsx).
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/app/pipelines/p-1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/kanban/useBoard", () => ({
  useBoard: () => ({
    data: {
      pipeline: { id: "p-1", name: "Sales", vocabulary: null, settings: null },
      stages: [],
      leads: [],
    },
    isLoading: false,
    error: null,
    pulses: new Map(),
    realtimeStatus: "SUBSCRIBED",
    seguranca: { divergencias: 0, ultimaVerificacao: null },
  }),
}));
vi.mock("@/hooks/kanban/useBulkAction", () => ({
  useBulkAction: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u-1" }),
  useActiveOrg: () => ({ orgId: "org-1", role: "agent" }),
  usePermission: () => false,
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({
  useAssignableAgents: () => ({ data: [] }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/kanban/FilterBar", () => ({ FilterBar: () => null }));
vi.mock("@/components/kanban/NewLeadDialog", () => ({ NewLeadDialog: () => null }));
vi.mock("@/components/kanban/KanbanBoard", () => ({ KanbanBoard: () => null }));
// A ficha do negócio é a MESMA do quadro (dossiê, tarefas, propostas): abrir o
// dossiê inteiro aqui mediria a ficha, não a aba.
vi.mock("@/components/kanban/LeadDossier", () => ({ LeadDossier: () => null }));
vi.mock("@/hooks/kanban/useLeadsPaginados", () => ({
  LEADS_POR_PAGINA: 50,
  useLeadsPaginados: (...args: unknown[]) => useLeadsPaginados(...args),
}));
vi.mock("@/components/kanban/BulkActionBar", () => ({ BulkActionBar: () => null }));

const FUNIS = [
  { id: "p-1", name: "Sales" },
  { id: "p-2", name: "Suporte" },
  { id: "p-3", name: "Parcerias" },
];

const FUNIL_LEVE = {
  id: "p-1",
  name: "Sales",
  vocabulary: null,
  settings: {},
} as unknown as Pipeline;
const ETAPAS = [
  { id: "e-1", name: "Prospecting", position: 0, is_won: false, is_lost: false },
] as unknown as Stage[];

/** Os negócios da página que a rota devolveria — dois, com `has_more`. */
const PAGINA = {
  leads: [
    {
      id: "l-1",
      title: "Negócio A",
      stage_id: "e-1",
      value_cents: 125_000,
      currency: "BRL",
      last_activity_at: "2026-10-01T12:00:00.000Z",
    },
    {
      id: "l-2",
      title: "Negócio B",
      stage_id: "e-1",
      value_cents: null,
      currency: null,
      last_activity_at: null,
    },
  ],
  // Sem `total` (a rota não conta mais; ver o cabeçalho de `ListaDoFunil`):
  // o que a tela sabe é o `perPage` que pediu e o `hasMore` que voltou.
  page: 1,
  perPage: 2,
  hasMore: true,
};

beforeEach(() => {
  push.mockClear();
  useLeadsPaginados.mockReset();
  useLeadsPaginados.mockReturnValue({ data: PAGINA, isLoading: false, error: null });
});

describe("quick pipeline switching", () => {
  it("with one pipeline, shows the h1 and no selector", () => {
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Sales"
        role="admin"
        funis={[{ id: "p-1", name: "Sales" }]}
        funilInicial={FUNIL_LEVE}
        etapasIniciais={ETAPAS}
      />,
    );

    expect(screen.getByRole("heading", { name: "Sales" })).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("with multiple pipelines, the title becomes a selector of active pipelines", async () => {
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Sales"
        role="admin"
        funis={FUNIS}
        funilInicial={FUNIL_LEVE}
        etapasIniciais={ETAPAS}
      />,
    );

    // O h1 continua existindo para leitor de tela, escondido do olho.
    expect(screen.getByRole("heading", { name: "Sales" })).toBeTruthy();

    const seletor = screen.getByRole("combobox", { name: "Trocar de funil: Vendas" });
    await userEvent.click(seletor);

    expect(await screen.findByRole("option", { name: "Sales" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Suporte" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Parcerias" })).toBeTruthy();
  });

  it("choosing another pipeline navigates to its board without a query string", async () => {
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Sales"
        role="admin"
        funis={FUNIS}
        funilInicial={FUNIL_LEVE}
        etapasIniciais={ETAPAS}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Trocar de funil: Vendas" }));
    await userEvent.click(await screen.findByRole("option", { name: "Suporte" }));

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/app/pipelines/p-2");
  });

  it("choosing the current pipeline does not navigate", async () => {
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Sales"
        role="admin"
        funis={FUNIS}
        funilInicial={FUNIL_LEVE}
        etapasIniciais={ETAPAS}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Trocar de funil: Vendas" }));
    await userEvent.click(await screen.findByRole("option", { name: "Sales" }));

    expect(push).not.toHaveBeenCalled();
  });
});

describe("the pipeline's third tab (Lista)", () => {
  const montar = (visoes = FUNIS) =>
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Sales"
        role="admin"
        funis={visoes}
        funilInicial={FUNIL_LEVE}
        etapasIniciais={ETAPAS}
      />,
    );

  it("all three views coexist in the switch, and Quadro remains the default", () => {
    montar();

    expect(screen.getByTestId("visao-quadro").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("visao-calendario").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("visao-lista").getAttribute("aria-pressed")).toBe("false");
    // O quadro é o padrão: a aba nova não sequestra a tela de quem só move card.
    expect(screen.queryByTestId("lista-do-funil")).toBeNull();
  });

  it("⭐ clicking Lista mounts the list with deals FROM THE PAGE returned by the route", async () => {
    montar();

    await userEvent.click(screen.getByTestId("visao-lista"));

    expect(screen.getByTestId("visao-lista").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("lista-do-funil")).toBeTruthy();
    // A página 1 é o que a lista pede ao montar; sem `?page=` a lista não é
    // paginada — é o quadro com outra cara.
    expect(useLeadsPaginados).toHaveBeenLastCalledWith("p-1", 1, {});
    expect(screen.getByText("Negócio A")).toBeTruthy();
    expect(screen.getByText("Negócio B")).toBeTruthy();
  });

  it("`Próxima` advances the page — the database request changes, not the list filter", async () => {
    montar();

    await userEvent.click(screen.getByTestId("visao-lista"));
    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(useLeadsPaginados).toHaveBeenLastCalledWith("p-1", 2, {});
  });

  it("⭐ the screen reports the CURRENT page without promising an exact total", async () => {
    montar();

    await userEvent.click(screen.getByTestId("visao-lista"));

    expect(screen.getByText("page 1")).toBeTruthy();
    expect(screen.queryByText(/de \d/)).toBeNull();
  });

  it("without `has_more` there is no Próxima button — the last page does not promise another", async () => {
    useLeadsPaginados.mockReturnValue({
      data: { ...PAGINA, hasMore: false, page: 1 },
      isLoading: false,
      error: null,
    });
    montar();

    await userEvent.click(screen.getByTestId("visao-lista"));

    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("returning to Quadro unmounts the list (a view is a perspective, not a stack)", async () => {
    montar();

    await userEvent.click(screen.getByTestId("visao-lista"));
    expect(screen.getByTestId("lista-do-funil")).toBeTruthy();

    await userEvent.click(screen.getByTestId("visao-quadro"));
    expect(screen.queryByTestId("lista-do-funil")).toBeNull();
  });
});
