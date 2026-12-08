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


const REFUSAL = "Este funil tem 3 negócios: excluir levaria as etapas junto.";

function withQuery(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("confirming the deletion of the drawer", () => {
  it("it's a `alertdialog` that holds focus, not a warning loose on the page", async () => {
    const user = userEvent.setup();
    render(
      withQuery(<PipelinesClient funis={[]} arquivados={[ARCHIVED]} podeGerenciar podeImportar />),
    );

    await user.click(screen.getByTestId("arquivados-abrir"));
    await user.click(screen.getByTestId(`excluir-arquivado-${ARCHIVED.id}`));



    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("This can't be undone:");


    expect(dialog.contains(document.activeElement)).toBe(true);


    for (let i = 0; i < 8; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }


    expect(mocks.arquivar).not.toHaveBeenCalled();
    expect(mocks.editar).not.toHaveBeenCalled();
  });

  it("only delete after clicking on “Delete forever”, and refuse without closing", async () => {
    const user = userEvent.setup();
    mocks.arquivar.mockImplementation((vars: unknown, options: { onError: (e: unknown) => void }) =>
      options.onError(new Error(REFUSAL)),
    );

    render(
      withQuery(<PipelinesClient funis={[]} arquivados={[ARCHIVED]} podeGerenciar podeImportar />),
    );

    await user.click(screen.getByTestId("arquivados-abrir"));
    await user.click(screen.getByTestId(`excluir-arquivado-${ARCHIVED.id}`));
    await user.click(screen.getByTestId(`excluir-confirmar-${ARCHIVED.id}`));

    expect(mocks.arquivar).toHaveBeenCalledTimes(1);


    expect(await screen.findByTestId(`excluir-erro-${ARCHIVED.id}`)).toHaveTextContent(REFUSAL);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});

describe("the drawer button", () => {
  it("says WHICH list it controls, with `aria-controls` pointing to `ul`", async () => {
    const user = userEvent.setup();
    render(
      withQuery(<PipelinesClient funis={[]} arquivados={[ARCHIVED]} podeGerenciar podeImportar />),
    );

    const button = screen.getByTestId("arquivados-abrir");
    await user.click(button);

    const id = button.getAttribute("aria-controls");
    expect(id).toBeTruthy();

    const list = document.getElementById(id as string);
    expect(list?.tagName).toBe("UL");

    expect(list).toContainElement(screen.getByTestId(`arquivado-${ARCHIVED.id}`));

    expect(button).toHaveAttribute("aria-expanded", "true");
  });
});

describe("the line error", () => {
  it("does not use the same testid on both sides of the screen when the funnel is on both", async () => {
    const user = userEvent.setup();
    mocks.editar.mockImplementation((vars: unknown, options: { onError: (e: unknown) => void }) =>
      options.onError(new Error(REFUSAL)),
    );

    render(
      withQuery(
        <PipelinesClient funis={[ARCHIVED]} arquivados={[ARCHIVED]} podeGerenciar podeImportar />,
      ),
    );

    await user.click(screen.getByTestId("arquivados-abrir"));


    await user.click(screen.getByTestId(`desarquivar-${ARCHIVED.id}`));


    expect(await screen.findByTestId(`erro-${ARCHIVED.id}`)).toHaveTextContent(REFUSAL);

    const ofGaveta = screen.getByTestId(`erro-arquivado-${ARCHIVED.id}`);
    expect(ofGaveta).toHaveTextContent(REFUSAL);
    expect(ofGaveta).not.toBe(screen.getByTestId(`erro-${ARCHIVED.id}`));
  });
});
