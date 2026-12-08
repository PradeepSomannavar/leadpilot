import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PipelinesClient, type PipelineListItem } from "@/app/app/kanban/_client";

const mocks = vi.hoisted(() => ({
  criar: vi.fn(),
  editar: vi.fn(),
  arquivar: vi.fn(),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({
    orgId: "org-1",
    name: "Clínica",
    role: "admin",
    cliente_pela_agenda: false,
  }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/pipelines/usePipelines", () => ({
  useCreatePipeline: () => ({ isPending: false, mutate: mocks.criar }),
  useEditPipeline: () => ({ isPending: false, mutate: mocks.editar }),
  useArchivePipeline: () => ({ isPending: false, mutate: mocks.arquivar }),
}));
vi.mock("@/app/app/kanban/_components/ImportarLeads", () => ({ ImportLeads: () => null }));

const ARCHIVED: PipelineListItem = {
  id: "funil-velho",
  name: "Comercial 2025",
  slug: "comercial-2025",
  description: null,
  position: 1,
  is_default: false,
};

function withQuery(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("open an archived funnel (#1298, item 1)", () => {
  it("the name of the archived funnel leads to its board, without going through the archive", async () => {
    const user = userEvent.setup();
    render(
      withQuery(<PipelinesClient funis={[]} arquivados={[ARCHIVED]} podeGerenciar podeImportar />),
    );

    await user.click(screen.getByTestId("arquivados-abrir"));

    const link = screen.getByTestId(`abrir-arquivado-${ARCHIVED.id}`);
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", `/app/pipelines/${ARCHIVED.id}`);


    await user.click(link);
    expect(mocks.arquivar).not.toHaveBeenCalled();
    expect(mocks.editar).not.toHaveBeenCalled();
    expect(mocks.criar).not.toHaveBeenCalled();
  });

  it("the drawer says that opening is read-only, so clicking doesn't appear to unarchive", async () => {
    const user = userEvent.setup();
    render(
      withQuery(<PipelinesClient funis={[]} arquivados={[ARCHIVED]} podeGerenciar podeImportar />),
    );

    await user.click(screen.getByTestId("arquivados-abrir"));

    expect(screen.getByTestId("arquivados-explicacao").textContent).toMatch(/Read/i);
  });
});
