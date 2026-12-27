import { readFileSync } from "node:fs";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FollowupFlowPointerRow } from "@/hooks/followup/useFollowupFlows";

const h = vi.hoisted(() => ({
  lista: [] as unknown[],
  mutacao: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/followup/useFollowupFlows", () => ({
  useFollowupFlows: () => ({ data: h.lista }),
  useImportFollowupFlow: h.mutacao,
  useCreateFollowupFlow: h.mutacao,
  useDuplicateFollowupFlow: h.mutacao,
  useExportFollowupFlow: h.mutacao,
}));
vi.mock("@/hooks/followup/useFollowupFlow", () => ({ useDeleteFollowupFlow: h.mutacao, useRenameFollowupFlow: h.mutacao }));
vi.mock("@/hooks/followup/useInstallTemplate", () => ({ useInstallTemplate: h.mutacao }));
vi.mock("@/hooks/followup/useTriggerStages", () => ({ useTriggerStages: () => ({ etapas: [], carregando: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import { DeleteFollowupFlowButton } from "@/app/app/ai/followups/_components/DeleteFollowupFlowButton";
import { FlowsList } from "@/app/app/ai/followups/_components/FlowsList";
import { TemplatesDialog } from "@/app/app/ai/followups/_components/TemplatesDialog";
import { NewFlowDialog } from "@/app/app/ai/followups/_components/NewFlowDialog";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

afterEach(() => {
  cleanup();
  h.lista = [];
});

const textOfScreen = (el: HTMLElement) => (el.textContent ?? "").replace(/\s+/g, " ");

function inIdioma(idioma: Idioma, child: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <IdiomaProvider locale={idioma}>{child}</IdiomaProvider>
    </QueryClientProvider>
  );
}

const FLOW = {
  id: "11111111-1111-4111-8111-111111111111", name: "Recuperar carrito", status: "active",
  active_version_id: "22222222-2222-4222-8222-222222222222", handoff_policy: "pause", updated_at: "2026-10-19T12:00:00Z",
} as FollowupFlowPointerRow;

describe("create flow", () => {

  it("in Portuguese, as before", () => {
    render(inIdioma("en", <NewFlowDialog open onOpenChange={() => {}} />));
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create flow" })).toBeTruthy();
  });
});

describe("delete stream", () => {
  it("in English: the title with the name and the button", async () => {
    render(
      inIdioma("en", <DeleteFollowupFlowButton flowId={FLOW.id} flowName={FLOW.name} />),
    );
    await userEvent.setup({ delay: null }).click(screen.getByRole("button", { name: "Delete" }));
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo.textContent).toContain("Delete “Recuperar carrito”?");
    expect(within(dialogo).getByRole("button", { name: "Delete" })).toBeTruthy();
  });
});

describe("the list card", () => {

  it("in Portuguese: « Updated in » and « Pause », without the raw value", () => {
    h.lista = [FLOW];
    const { container } = render(inIdioma("en", <FlowsList initialData={[FLOW]} canWrite />));
    const screenLocal = textOfScreen(container);
    expect(screenLocal).toContain("Handoff");
    expect(screenLocal).toMatch(/Updated on/);
    expect(screenLocal).toContain("Pause");
    expect(screenLocal).not.toMatch(/\bpause\b/);
  });
});

describe("ready-made models", () => {

  it("in Portuguese, as before: « accompanies for 12 days »", () => {
    render(inIdioma("en", <TemplatesDialog open onOpenChange={() => {}} nomesExistentes={[]} />));
    expect(textOfScreen(document.body)).toMatch(/follows up for \d+ days/);
  });
});

describe("the « Queue » tab on the page", () => {
  it("goes through t(), and in English stays « Queue »", () => {
    const src = readFileSync("app/app/ai/followups/page.tsx", "utf8");
    expect(src).toMatch(/<TabsTrigger value="fila">\{t\("Queue"\)\}<\/TabsTrigger>/);
    expect(translate("Queue", "en")).toBe("Queue");
  });
});
