import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Pipeline, Stage } from "@/lib/kanban/types";

import { PipelinePageClient } from "./_client";

const { get, replace, push, canal, seguranca, busca } = vi.hoisted(() => ({
  get: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  canal: vi.fn(),
  seguranca: vi.fn(),
  busca: { atual: "" },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
  usePathname: () => "/app/pipelines/p-1",
  useSearchParams: () => new URLSearchParams(busca.atual),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));

vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opcoes: unknown) => {
    canal(opcoes);
    return { status: "SUBSCRIBED", ultimaEntrega: { current: null } };
  },
}));

vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({
  useRefetchDeSeguranca: (opcoes: unknown) => {
    seguranca(opcoes);
    return { divergencias: 0, ultimaVerificacao: null };
  },
}));

vi.mock("@/components/kanban/KanbanBoard", () => ({
  KanbanBoard: () => <div data-testid="quadro" />,
}));
vi.mock("@/components/kanban/CalendarioDoFunil", () => ({
  CalendarioDoFunil: () => <div data-testid="calendario" />,
}));
vi.mock("@/components/kanban/FilterBar", () => ({
  FilterBar: ({ filters, onChange }: { filters: object; onChange: (f: object) => void }) => (
    <button
      type="button"
      data-testid="mudar-filtro"
      onClick={() => onChange({ ...filters, search: "novo" })}
    />
  ),
}));
vi.mock("@/components/kanban/NewLeadDialog", () => ({ NewLeadDialog: () => null }));
vi.mock("@/components/kanban/BulkActionBar", () => ({ BulkActionBar: () => null }));
vi.mock("@/components/kanban/LeadDossier", () => ({ LeadDossier: () => null }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));

/** A leitura leve do server component (#3172, item 4): funil e etapas, sem negócio. */
const FUNIL_LEVE = {
  id: "p-1",
  name: "Sales",
  vocabulary: null,
  settings: {},
} as unknown as Pipeline;
const ETAPAS = [
  { id: "e-1", name: "Prospecting", position: 0, is_won: false, is_lost: false },
] as unknown as Stage[];

/** Um negócio SÓ no quadro e outro SÓ na página da lista: é assim que se vê de
 *  onde veio cada linha, mesmo que a chamada do quadro nem aconteça. */
const DO_QUADRO = { id: "l-quadro", title: "Negócio do quadro", stage_id: "e-1" };
const DA_LISTA = {
  id: "l-lista",
  title: "Negócio da lista",
  stage_id: "e-1",
  value_cents: 100_000,
  currency: "BRL",
  last_activity_at: null,
};

beforeEach(() => {
  get.mockReset();
  replace.mockReset();
  push.mockReset();
  canal.mockReset();
  seguranca.mockReset();
  busca.atual = "";
  get.mockImplementation(async (caminho: string) => {
    if (caminho.includes("/board")) {
      return { data: { pipeline: FUNIL_LEVE, stages: ETAPAS, leads: [DO_QUADRO] } };
    }
    if (caminho.includes("/leads?")) {
      return { data: [DA_LISTA], meta: { page: 1, per_page: 50, has_more: false } };
    }
    return {};
  });
  replace.mockImplementation((url: string) => {
    busca.atual = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
  });
});

function montar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={cliente}>
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Sales"
        role="admin"
        funis={[{ id: "p-1", name: "Sales" }]}
        funilInicial={FUNIL_LEVE}
        etapasIniciais={ETAPAS}
      />
    </QueryClientProvider>,
  );
}

/** As chamadas ao caminho dado — a régua de "leu o quadro" e "leu a página". */
const chamadas = (trecho: string) => get.mock.calls.filter(([c]) => String(c).includes(trecho));

describe("the Lista tab opens without the cost of reading the board", () => {
  it("⭐ `?visao=lista` opens the list WITHOUT any board request", async () => {
    busca.atual = "visao=lista";
    montar();

    // A lista está na tela: o efeito do item 4 é a lista aparecer sem esperar o
    // quadro — e não "aparecer mais rápido".
    expect(await screen.findByTestId("lista-do-funil")).toBeTruthy();
    // Ela é a página da rota paginada, com os negócios DELA.
    await waitFor(() => expect(chamadas("/leads?").length).toBeGreaterThan(0));
    expect(screen.getByText("Negócio da lista")).toBeTruthy();

    // ⭐ A PROVA: a leitura do quadro inteiro não saiu. Sem a mudança, este
    // `expect` é o que fica vermelho (a chamada ao quadro acontece sempre).
    expect(chamadas("/board")).toHaveLength(0);
    expect(screen.queryByText("Negócio do quadro")).toBeNull();
    // E o que acompanha a leitura cara vai junto: canal e rede de segurança.
    expect(canal).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
    expect(seguranca).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  });

  it("Quadro reads the board (control: the check above really measures it)", async () => {
    montar();

    expect(await screen.findByTestId("quadro")).toBeTruthy();
    await waitFor(() => expect(chamadas("/board")).toHaveLength(1));
    expect(canal).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
    expect(screen.queryByTestId("lista-do-funil")).toBeNull();
  });

  it("Calendário keeps reading the board, as it does today", async () => {
    busca.atual = "visao=calendario";
    montar();

    expect(await screen.findByTestId("calendario")).toBeTruthy();
    await waitFor(() => expect(chamadas("/board")).toHaveLength(1));
  });

  it("clicking Lista writes the view to the URL without carrying the filter", async () => {
    busca.atual = "q=abc";
    montar();

    await userEvent.click(screen.getByTestId("visao-lista"));

    expect(replace).toHaveBeenLastCalledWith("/app/pipelines/p-1?q=abc&visao=lista", {
      scroll: false,
    });
    expect(await screen.findByTestId("lista-do-funil")).toBeTruthy();
  });

  it("the view survives filter rewrites — typing in search does not restore the board", async () => {
    busca.atual = "visao=lista";
    montar();

    await screen.findByTestId("lista-do-funil");
    await userEvent.click(screen.getByTestId("mudar-filtro"));

    expect(replace).toHaveBeenLastCalledWith("/app/pipelines/p-1?q=novo&visao=lista", {
      scroll: false,
    });
    expect(screen.getByTestId("lista-do-funil")).toBeTruthy();
    expect(chamadas("/board")).toHaveLength(0);
  });
});
