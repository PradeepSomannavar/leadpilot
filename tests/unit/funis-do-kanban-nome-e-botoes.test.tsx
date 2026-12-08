import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PipelinesClient, type PipelineListItem } from "@/app/app/kanban/_client";


vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({
    orgId: "org-1",
    name: "Clínica",
    role: "admin",
    cliente_pela_agenda: true,
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/pipelines/usePipelines", () => ({
  useCreatePipeline: () => ({ isPending: false, mutate: vi.fn() }),
  useEditPipeline: () => ({ isPending: false, mutate: vi.fn() }),
  useArchivePipeline: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/app/app/kanban/_components/ImportarLeads", () => ({ ImportLeads: () => null }));

const PATTERN: PipelineListItem = {
  id: "f-padrao",
  name: "Orders",
  slug: "pedidos",
  description: null,
  position: 1,
  is_default: true,
  is_client_pipeline: true,
};
const SIMPLE: PipelineListItem = {
  id: "f-simples",
  name: "Comercial",
  slug: "comercial",
  description: "Entrada do time comercial",
  position: 2,
  is_default: false,
  is_client_pipeline: false,
};

function withQuery(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

afterEach(cleanup);

function open(canManage = true) {
  return render(
    withQuery(
      <PipelinesClient
        funis={[PATTERN, SIMPLE]}
        arquivados={[]}
        podeGerenciar={canManage}
        podeImportar
      />,
    ),
  );
}


const classes = (el: Element) => el.className.split(/\s+/).filter(Boolean);


const card = (id: string) => screen.getByTestId(`funil-${id}`);

const row = (id: string) =>
  screen.getByTestId(`abrir-${id}`).parentElement!.parentElement!;


const columnName = (id: string) => screen.getByTestId(`abrir-${id}`).parentElement!;


const groupOfActions = (id: string) => screen.getByTestId(`renomear-${id}`).parentElement!;

const BUTTONS_OF_ACTION = ["renomear", "padrao", "clientes", "arquivar"] as const;

describe("funnel line — name doesn't disappear and buttons don't leak (#3127)", () => {
  it("with ~900px (the class is there), the funnel line MAY break", () => {
    open();
    for (const id of [PATTERN.id, SIMPLE.id]) {
      expect(classes(row(id))).toContain("sm:flex-wrap");

      expect(classes(row(id))).toContain("sm:flex-row");
    }
  });

  it("the floor of the name column is the CONTENT — no `min-w-*` replaces it", () => {
    open();
    for (const id of [PATTERN.id, SIMPLE.id]) {
      const column = classes(columnName(id));
      expect(column.filter((c) => /(^|:)min-w-/.test(c)), `coluna do nome do ${id}`).toEqual([]);

      expect(column).toContain("flex-1");
    }
  });

  it("⭐ the stock group does NOT have `shrink-0` (the cause) and may shrink/break", () => {
    open();
    for (const id of [PATTERN.id, SIMPLE.id]) {
      const group = classes(groupOfActions(id));
      expect(group, `grupo de ações do ${id}`).not.toContain("shrink-0");

      expect(group).toContain("flex-wrap");

      expect(group).toContain("min-w-0");
    }
  });

  it("name and seals appear IN ENTIRETY, within the name column", () => {
    open();


    expect(screen.getByText("Orders")).toBeTruthy();
    expect(screen.getByText("Comercial")).toBeTruthy();

    expect(columnName(PATTERN.id)).toContainElement(screen.getByText("Orders"));



    const rowPattern = columnName(PATTERN.id);
    expect(rowPattern).toHaveTextContent("Default");
    expect(rowPattern).toHaveTextContent("Clients");
  });

  it("the FOUR action buttons exist and are INSIDE the card, in the same group", () => {
    open();


    for (const action of BUTTONS_OF_ACTION) {
      const button = screen.getByTestId(`${action}-${SIMPLE.id}`);

      expect(card(SIMPLE.id)).toContainElement(button);

      expect(groupOfActions(SIMPLE.id)).toContainElement(button);
    }

    expect(screen.queryByTestId(`padrao-${PATTERN.id}`)).toBeNull();
    for (const action of ["renomear", "clientes", "arquivar"] as const) {
      expect(groupOfActions(PATTERN.id)).toContainElement(screen.getByTestId(`${action}-${PATTERN.id}`));
    }
  });

  it("the order is name → slug → actions: group is on the right, breaks down", () => {
    open();
    const children = Array.from(row(SIMPLE.id).children);
    const name = columnName(SIMPLE.id);
    const group = groupOfActions(SIMPLE.id);


    expect(children.indexOf(name)).toBeLessThan(children.indexOf(group));

    const slug = children.find((f) => f.textContent?.startsWith("/comercial"));
    expect(slug).toBeTruthy();
    expect(children.indexOf(name)).toBeLessThan(children.indexOf(slug!));
    expect(children.indexOf(slug!)).toBeLessThan(children.indexOf(group));
  });

  it("CONTROL: without permission to manage there is no button to leak", () => {


    open(false);
    for (const action of BUTTONS_OF_ACTION) {
      expect(screen.queryByTestId(`${action}-${SIMPLE.id}`)).toBeNull();
    }

    expect(screen.getByText("Comercial")).toBeTruthy();
  });
});
