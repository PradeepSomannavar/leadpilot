import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fireEvent, render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { NAV_GROUPS } from "@/lib/navigation/catalogo";
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";

// O caminho é o do menu, não um nome solto: "Configurações › Funis" mandava
// para um lugar que o menu não tem. Lido do catálogo para não envelhecer.
const crm = NAV_GROUPS.find((g) => g.id === "crm")!;
const etapas = NAV_DESTINATIONS.find((d) => d.href === "/app/settings/tenant/pipelines")!;
const ONDE_CADASTRAR = `add it in ${crm.label} › ${crm.hub!.label} › ${etapas.label}.`;
import { afterEach, describe, expect, it, vi } from "vitest";

import { LoseLeadDialog } from "@/components/kanban/LoseLeadDialog";
import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";
import { motivosDoFunil } from "@/lib/leads/motivos-de-perda-do-funil";
import { MOTIVO_DA_TRANSFERENCIA } from "@/lib/leads/motivo-da-perda";
import type { BoardData } from "@/lib/kanban/types";

const { apiPost } = vi.hoisted(() => ({
  // `unknown[]` nos parâmetros de propósito: o mock é chamado com dois argumentos
  // (rota e corpo) e um `vi.fn()` sem parâmetro nenhum reprova o typecheck (TS2554).
  apiPost: vi.fn(async (..._args: unknown[]) => ({ data: {} })),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (...args: unknown[]) => apiPost(...(args as [string, unknown])),
    patch: vi.fn(async () => ({ data: {} })),
    get: vi.fn(async () => ({ data: {} })),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/kanban/local-echo", () => ({
  marcarEcoLocal: vi.fn(),
  liberarEcoLocal: vi.fn(),
  ehEcoLocal: () => false,
}));

if (!("ResizeObserver" in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
}

const PIL = "funil-da-918";
const LEAD = "lead-da-918";

afterEach(() => {
  cleanup();
  apiPost.mockClear();
});

/** Um cliente novo por caso: cache compartilhada entre casos esconderia o defeito. */
function comFunil(settings: Record<string, unknown>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  qc.setQueryData(chaveDoQuadro(PIL), { pipeline: { settings } } as unknown as BoardData);
  return qc;
}

function abrir(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <LoseLeadDialog open onOpenChange={() => {}} leadId={LEAD} pipelineId={PIL} />
    </QueryClientProvider>,
  );
}

/** Pelas VALUES, não pelos rótulos: o valor é o contrato com o servidor. */
const valuesDosMotivos = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('input[name="lost-reason"]')).map(
    (r) => r.value,
  );

const radio = (valor: string) =>
  document.querySelector<HTMLInputElement>(`input[name="lost-reason"][value="${valor}"]`)!;

const confirmar = () => screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;

describe("motivos de perda configurados no funil", () => {
  it("oferece os CADASTRADOS no funil e some com o padrão do produto", () => {
    abrir(comFunil({ lost_reasons: ["No budget", "Fora do perfil"] }));

    expect(valuesDosMotivos()).toEqual(["No budget", "Fora do perfil", "other"]);
    // O padrão do produto não pode sobrar: motivo que o funil não tem é 22023 na cara do operador.
    expect(screen.queryByText("Payment failed")).toBeNull();
  });

  it("grava o motivo do funil escolhido, com o texto dele", async () => {
    abrir(comFunil({ lost_reasons: ["No budget", "Fora do perfil"] }));

    fireEvent.click(radio("Fora do perfil"));
    fireEvent.click(confirmar());

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/lose`, {
      lost_reason: "Fora do perfil",
    });
  });

  it("⭐ com funil configurado, 'Outro' SEM detalhe grava `other` — o escape que o servidor aceita", async () => {
    abrir(comFunil({ lost_reasons: ["No budget"] }));

    fireEvent.click(radio("other"));
    expect(confirmar().disabled).toBe(false);

    fireEvent.click(confirmar());
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/lose`, { lost_reason: "other" });
  });

  it("com funil configurado, 'Outro' recusa ANTES DO CLIQUE o texto que o servidor negaria", () => {
    abrir(comFunil({ lost_reasons: ["No budget"] }));

    fireEvent.click(radio("other"));
    // O rótulo é "opcional" nos dois casos: deixar em branco é uma saída válida.
    const detalhe = screen.getByLabelText(/Detail \(optional\)/);
    fireEvent.change(detalhe, { target: { value: "No budget" } });
    expect(confirmar().disabled).toBe(false); // valor que o funil aceita

    fireEvent.change(detalhe, { target: { value: "Cliente mudou de ideia" } });
    expect(confirmar().disabled).toBe(true); // fora da lista: o trigger recusaria
    expect(apiPost).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "That loss reason isn't on this pipeline's list — choose one of the configured reasons.",
    );
  });

  it("com funil configurado, 'Outro' diz ONDE se cadastra um motivo novo", () => {
    // Beco sem saída: a tela oferece "Outro", recusa todo texto que não seja um
    // motivo já cadastrado, e sem esta frase não diz onde se cadastra um novo.
    abrir(comFunil({ lost_reasons: ["No budget"] }));
    fireEvent.click(radio("other"));
    expect(screen.getByText(ONDE_CADASTRAR, { exact: false })).toBeTruthy();
  });

  it("sem funil configurado a frase NÃO aparece antes de digitar — nada a corrigir ainda", () => {
    abrir(comFunil({}));
    fireEvent.click(radio("other"));
    expect(screen.queryByText(ONDE_CADASTRAR, { exact: false })).toBeNull();
  });

  it("BUG REPRODUZIDO (crm.fabrasoftware.com.br): sem funil configurado, texto livre em 'Outro' é recusado ANTES do clique, não 500 depois", () => {
    abrir(comFunil({}));

    fireEvent.click(radio("other"));
    const detalhe = screen.getByLabelText(/Detail \(optional\)/);
    fireEvent.change(detalhe, { target: { value: "Lead optou em outra solução" } });

    expect(confirmar().disabled).toBe(true);
    expect(apiPost).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "That loss reason isn't on this pipeline's list — choose one of the configured reasons.",
    );
    expect(screen.getByText(ONDE_CADASTRAR, { exact: false })).toBeTruthy();
  });

  it("sem funil configurado, o padrão do produto e o 'other' vazio continuam valendo", async () => {
    abrir(comFunil({}));
    expect(valuesDosMotivos()).toEqual(
      CANONICAL_LOST_REASONS.filter((motivo) => motivo !== MOTIVO_DA_TRANSFERENCIA),
    );

    fireEvent.click(radio("other"));
    expect(confirmar().disabled).toBe(false);
    fireEvent.click(confirmar());

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/lose`, { lost_reason: "other" });
  });

  it("funil com lista VAZIA cai no padrão — nunca numa janela sem motivo nenhum", () => {
    abrir(comFunil({ lost_reasons: [] }));
    expect(valuesDosMotivos()).toEqual(
      CANONICAL_LOST_REASONS.filter((motivo) => motivo !== MOTIVO_DA_TRANSFERENCIA),
    );
  });

  it("⭐ o motivo de SISTEMA não é oferecido — nem sem funil configurado, nem com ele cadastrado", () => {
    abrir(comFunil({}));
    expect(valuesDosMotivos()).not.toContain(MOTIVO_DA_TRANSFERENCIA);
    // O rótulo que o dava por legítimo na tela também não pode aparecer.
    expect(screen.queryByText("Moved to another pipeline")).toBeNull();

    cleanup();
    // Cadastrado NO FUNIL também não volta: a exclusão da métrica no banco é
    // incondicional, então a lista do operador não pode reintroduzir o atalho.
    abrir(comFunil({ lost_reasons: [MOTIVO_DA_TRANSFERENCIA, "No budget"] }));
    expect(valuesDosMotivos()).toEqual(["No budget", "other"]);
  });
});

describe("motivosDoFunil (a régua da leitura)", () => {
  it("mantém o texto como está no banco e deduplica ignorando espaços", () => {
    expect(
      motivosDoFunil({
        lost_reasons: ["No budget", "No budget", "", "Fora do perfil"],
      }),
    ).toEqual(["No budget", "Fora do perfil"]);
  });

  it("a chave do quadro não pode voltar a ser literal em lugar nenhum", () => {
    const raiz = process.cwd();
    for (const arquivo of [
      "hooks/kanban/useMotivosDePerdaDoFunil.ts",
      "tests/unit/kanban-motivos-de-perda-do-funil.test.tsx",
    ]) {
      expect(readFileSync(join(raiz, arquivo), "utf8"), arquivo).toContain("chaveDoQuadro(");
    }
    const hook = readFileSync(join(raiz, "hooks/kanban/useMotivosDePerdaDoFunil.ts"), "utf8");
    expect(hook.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")).not.toContain('"board"');
  });

  it("lixo no settings vira lista vazia, não motivo na tela", () => {
    expect(motivosDoFunil(null)).toEqual([]);
    expect(motivosDoFunil({})).toEqual([]);
    expect(motivosDoFunil({ lost_reasons: "No budget" })).toEqual([]);
  });
});

it("identifica o negócio sem alterar o motivo selecionado ou o cancelamento", () => {
  const qc = comFunil({ lost_reasons: ["No budget"] });
  const close = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <LoseLeadDialog
        open
        onOpenChange={close}
        leadId={LEAD}
        pipelineId={PIL}
        leadLabel="Negócio de teste"
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText("Negócio de teste")).toBeInTheDocument();
  expect(valuesDosMotivos()).toEqual(["No budget", "other"]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledWith(false);
  expect(apiPost).not.toHaveBeenCalled();
});
