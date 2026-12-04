import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ListaDoFunil } from "./ListaDoFunil";
import type { LeadFilters } from "@/lib/kanban/filters";
import type { Pipeline, Stage } from "@/lib/kanban/types";

const { useLeadsPaginados: useLeadsPaginated } = vi.hoisted(() => ({ useLeadsPaginados: vi.fn() }));

vi.mock("@/hooks/kanban/useLeadsPaginados", () => ({
  LEADS_POR_PAGINA: 50,
  useLeadsPaginados: (...args: unknown[]) => useLeadsPaginated(...args),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("./LeadDossier", () => ({ LeadDossier: () => null }));

const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = { id: "p-1", name: "Sales", vocabulary: null, settings: {} } as unknown as Pipeline;
const STAGES = [
  { id: "e-1", name: "Prospecting", position: 0, is_won: false, is_lost: false },
] as unknown as Stage[];

const PAGE = {
  leads: [{ id: "l-1", title: "Negócio A", stage_id: "e-1", value_cents: null, currency: null }],
  page: 1,
  perPage: 50,
  hasMore: true,
};

function mount(filters: LeadFilters) {
  return render(<ListaDoFunil pipelineId="p-1" pipeline={PIPELINE} stages={STAGES} filtros={filters} />);
}

beforeEach(() => {
  useLeadsPaginated.mockReset();
  useLeadsPaginated.mockReturnValue({ data: PAGE, isLoading: false, error: null });
});

describe("The list and filter bar", () => {
  it("⭐ Owner and status from the bar enter the page request", () => {
    mount({ owner: ANA, status: "open" });

    expect(useLeadsPaginated).toHaveBeenLastCalledWith("p-1", 1, { owner: ANA, status: "open" });
  });

  it("All in the bar, `any`/`all`, creates no filter and covers the whole pipeline", () => {
    mount({ owner: "any", status: "all" });

    expect(useLeadsPaginated).toHaveBeenLastCalledWith("p-1", 1, {});
  });

  it("A NEW filter returns to page 1 — the old page 2 is not the new page 2", async () => {
    const { rerender } = mount({});
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(useLeadsPaginated).toHaveBeenLastCalledWith("p-1", 2, {});

    rerender(
      <ListaDoFunil pipelineId="p-1" pipeline={PIPELINE} stages={STAGES} filtros={{ owner: ANA }} />,
    );

    expect(useLeadsPaginated).toHaveBeenLastCalledWith("p-1", 1, { owner: ANA });
  });

  it("A filter the list does NOT yet apply is stated on screen using the bar's name", () => {
    mount({ owner: ANA, search: "pizzaria", tag: ["vip"], overdueOnly: true });

    const notice = screen.getByTestId("lista-filtros-fora");
    expect(notice.textContent).toContain("Search, Tag, Overdue only");
    expect(notice.textContent).not.toContain("Owner");
  });

  it("With only filters the list applies, no notice appears", () => {
    mount({ owner: ANA, status: "won" });

    expect(screen.queryByTestId("lista-filtros-fora")).toBeNull();
  });

  it("An empty filtered result says with this filter, not that the pipeline is empty", () => {
    useLeadsPaginated.mockReturnValue({
      data: { leads: [], page: 1, perPage: 50, hasMore: false },
      isLoading: false,
      error: null,
    });
    mount({ owner: ANA });

    expect(screen.getByText("No deals match this filter.")).toBeTruthy();
  });
});
