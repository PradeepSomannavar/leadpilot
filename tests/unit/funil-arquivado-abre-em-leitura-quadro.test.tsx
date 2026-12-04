import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Pipeline, Stage } from "@/lib/kanban/types";


const visa = vi.hoisted(() => ({
  somenteLeitura: null as boolean | null,
  podeRenomearEtapa: null as boolean | null,
}));

const archived = vi.hoisted(() => ({ valor: true }));
const loading = vi.hoisted(() => ({ valor: false }));
const parameters = vi.hoisted(() => ({ valor: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/pipelines/p-1",
  useSearchParams: () => new URLSearchParams(parameters.valor),
}));
vi.mock("@/hooks/kanban/useBoard", () => ({

  useBoard: (id: string, lead: string | null, options?: { enabled?: boolean }) => ({
    data: loading.valor || options?.enabled === false ? undefined : {
      pipeline: {
        id: "p-1",
        name: "Comercial 2025",
        vocabulary: null,
        settings: {},
        is_archived: archived.valor,
      },
      stages: [],
      leads: [],
    },
    isLoading: loading.valor,
    error: null,
    pulses: [],
    realtimeStatus: "SUBSCRIBED",
    seguranca: { divergencias: 0, ultimaVerificacao: null },
  }),
}));
vi.mock("@/components/kanban/FilterBar", () => ({ FilterBar: () => null }));
vi.mock("@/components/kanban/NewLeadDialog", () => ({ NewLeadDialog: () => null }));
vi.mock("@/components/kanban/BulkActionBar", () => ({ BulkActionBar: () => null }));
vi.mock("@/components/kanban/ListaDoFunil", () => ({ ListaDoFunil: () => null }));
vi.mock("@/components/kanban/CalendarioDoFunil", () => ({ CalendarioDoFunil: () => null }));
vi.mock("@/components/kanban/KanbanBoard", () => ({
  KanbanBoard: (props: { somenteLeitura?: boolean; podeRenomearEtapa?: boolean }) => {
    visa.somenteLeitura = props.somenteLeitura ?? false;
    visa.podeRenomearEtapa = props.podeRenomearEtapa ?? false;
    return <div data-testid="quadro" />;
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

const PIPELINE_LIGHT = {
  id: "p-1",
  name: "Comercial 2025",
  vocabulary: null,
  settings: {},
  is_archived: true,
} as unknown as Pipeline;
const STAGES = [
  { id: "e-1", name: "Prospecting", position: 0, is_won: false, is_lost: false },
] as unknown as Stage[];

function buildPage() {
  return import("@/app/app/pipelines/[id]/_client").then(({ PipelinePageClient }) =>
    render(
      <PipelinePageClient
        pipelineId="p-1"
        initialName="Comercial 2025"
        role="admin"
        funis={[]}
        funilInicial={PIPELINE_LIGHT}
        etapasIniciais={STAGES}
      />,
    ),
  );
}

beforeEach(() => {
  archived.valor = true;
  loading.valor = false;
  parameters.valor = "";
  visa.somenteLeitura = null;
  visa.podeRenomearEtapa = null;
});

describe("the page of an archived funnel (#1298, item 1)", () => {
  it("warns that it is reading and takes it back to Funis", async () => {
    await buildPage();

    const notice = screen.getByTestId("funil-arquivado-aviso");
    expect(notice.textContent).toMatch(/Archived/i);
    expect(notice.textContent).toMatch(/Read/i);
    expect(screen.getByTestId("funil-arquivado-ir-para-funis")).toHaveAttribute(
      "href",
      "/app/kanban",
    );
  });

  it("does not offer creating business or writing tabs (List and Calendar)", async () => {
    await buildPage();

    expect(screen.queryByRole("button", { name: /New deal/ })).toBeNull();
    expect(screen.queryByTestId("visao-quadro")).toBeNull();
    expect(screen.queryByTestId("visao-lista")).toBeNull();
    expect(screen.queryByTestId("visao-calendario")).toBeNull();
  });

  it("delivers the table to read, and without renaming the stage, not even for those who are admins", async () => {
    await buildPage();

    expect(visa.somenteLeitura).toBe(true);
    expect(visa.podeRenomearEtapa).toBe(false);
  });

  it("with ?vision=lista in the URL, the archived funnel still loads and shows the board", async () => {
    parameters.valor = "visao=lista";
    await buildPage();

    expect(screen.getByTestId("quadro")).toBeTruthy();
    expect(visa.somenteLeitura).toBe(true);
  });

  it("while the board loads, the server funnel already closes the New business and tabs", async () => {
    loading.valor = true;
    await buildPage();

    expect(screen.getByTestId("funil-arquivado-aviso")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New deal/ })).toBeNull();
    expect(screen.queryByTestId("visao-lista")).toBeNull();
  });

  it("none of this applies to the VIVO funnel: the button and tabs remain, and the board writes", async () => {
    archived.valor = false;
    await buildPage();

    expect(screen.queryByTestId("funil-arquivado-aviso")).toBeNull();
    expect(screen.getByRole("button", { name: /New deal/ })).toBeTruthy();
    expect(screen.getByTestId("visao-quadro")).toBeTruthy();
    expect(visa.somenteLeitura).toBe(false);
    expect(visa.podeRenomearEtapa).toBe(true);
  });
});
