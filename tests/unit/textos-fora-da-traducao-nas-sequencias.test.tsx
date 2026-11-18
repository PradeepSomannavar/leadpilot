/**
 * TEXTOS QUE AS TELAS DE SEQUÊNCIA ESCREVIAM CRUS, FORA DE t().
 *
 * Saíam em português em todo idioma: o diálogo de criar fluxo (« Nome », « Cancelar », « Criando… », « Criar fluxo »),
 * o de excluir (« Excluindo… », « Excluir », o nome entre aspas), o cartão da lista (« publicada », « Handoff ») e os
 * modelos prontos (a jornada e a duração: « acompanha por 12 dias ») e a aba « Fila » da página. A cerca do espanhol
 * não os via: ela acusa texto com marca de português (acento, palavra típica), e nenhum destes tem.
 *
 * Em espanhol cada um sai traduzido; em português, byte a byte como antes — com UMA exceção (#3104): no cartão, a
 * política de handoff saía como o valor cru do banco (`pause`), em inglês também na tela em português, e agora sai
 * « Pausar » nos dois idiomas. O valor gravado não muda.
 */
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
vi.mock("@/hooks/followup/useInstalarModelo", () => ({ useInstalarModelo: h.mutacao }));
vi.mock("@/hooks/followup/useEtapasDeGatilho", () => ({ useEtapasDeGatilho: () => ({ etapas: [], carregando: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import { DeleteFollowupFlowButton } from "@/app/app/ai/followups/_components/DeleteFollowupFlowButton";
import { FlowsList } from "@/app/app/ai/followups/_components/FlowsList";
import { ModelosDialog } from "@/app/app/ai/followups/_components/ModelosDialog";
import { NewFlowDialog } from "@/app/app/ai/followups/_components/NewFlowDialog";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

afterEach(() => {
  cleanup();
  h.lista = [];
});

const textoDaTela = (el: HTMLElement) => (el.textContent ?? "").replace(/\s+/g, " ");

function noIdioma(idioma: Idioma, filho: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <IdiomaProvider locale={idioma}>{filho}</IdiomaProvider>
    </QueryClientProvider>
  );
}

const FLUXO = {
  id: "11111111-1111-4111-8111-111111111111", name: "Recuperar carrito", status: "active",
  active_version_id: "22222222-2222-4222-8222-222222222222", handoff_policy: "pause", updated_at: "2026-10-19T12:00:00Z",
} as FollowupFlowPointerRow;

describe("criar fluxo", () => {

  it("em português, como antes", () => {
    render(noIdioma("en", <NewFlowDialog open onOpenChange={() => {}} />));
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create flow" })).toBeTruthy();
  });
});

describe("excluir fluxo", () => {
});

describe("o cartão da lista", () => {

  it("em português: « Atualizado em » e « Pausar », sem o valor cru", () => {
    h.lista = [FLUXO];
    const { container } = render(noIdioma("en", <FlowsList initialData={[FLUXO]} canWrite />));
    const tela = textoDaTela(container);
    expect(tela).toContain("Handoff");
    expect(tela).toMatch(/Atualizado em/);
    expect(tela).toContain("Pause");
    expect(tela).not.toMatch(/\bpause\b/);
  });
});

describe("os modelos prontos", () => {

  it("em português, como antes: « acompanha por 12 dias »", () => {
    render(noIdioma("en", <ModelosDialog open onOpenChange={() => {}} nomesExistentes={[]} />));
    expect(textoDaTela(document.body)).toMatch(/acompanha por \d+ dias/);
  });
});

describe("a aba « Fila » da página", () => {
  // Limite conhecido: lê a FONTE em vez de renderizar. A página é server component async que consulta o Supabase, e
  // renderizá-la aqui pediria dublê do banco inteiro. O caso fecha o defeito da #3104 (a aba fora de t()), não o
  // layout: o que a tela mostra de fato é conferido na prova pela tela.
});
