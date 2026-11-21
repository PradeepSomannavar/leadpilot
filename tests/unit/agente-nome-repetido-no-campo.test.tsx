import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { traduzir } from "@/lib/i18n/dicionario";

const ORG = "33333333-3333-4333-8333-333333333333";
const CANAL = "22222222-2222-4222-8222-222222222222";
const CREDENCIAL = "11111111-1111-4111-8111-111111111111";

// jsdom não implementa captura de ponteiro; o gatilho do Select do Radix lê
// `hasPointerCapture` antes de abrir (mesmo remédio dos outros testes desta tela).
beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

const acoes = vi.hoisted(() => ({ salvar: vi.fn(), publicar: vi.fn(), criar: vi.fn() }));
const empurrar = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: empurrar, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/app/ai/agents/[id]/_actions", () => ({
  saveAgentDraftAction: acoes.salvar,
  publishAgentAction: acoes.publicar,
  createMcpAgentAction: acoes.criar,
}));

import { toast } from "sonner";
import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

function abrirCriacao() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="create"
        provedorPadrao="anthropic"
        credentials={
          [
            {
              id: CREDENCIAL,
              organization_id: ORG,
              provider: "anthropic",
              label: "chave da casa",
              api_key_last4: "1234",
              validated_at: "2026-01-01T00:00:00Z",
              validation_error: null,
              models_available: [],
              is_active: true,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ] as never
        }
        channelSessions={[{ id: CANAL, display_name: "WhatsApp da clínica", status: "WORKING" }] as never}
      />
    </QueryClientProvider>,
  );
}

/** Preenche nome + modelo e escolhe a chave, na ordem em que a pessoa faria. */
async function preencherOFormulario(nome: string) {
  fireEvent.change(document.querySelector("#name")!, { target: { value: nome } });
  const modelo = await waitFor(() => {
    const el = document.querySelector("#model");
    if (!el || el.tagName !== "INPUT") throw new Error("o campo de modelo ainda é o combobox");
    return el as HTMLInputElement;
  });
  fireEvent.change(modelo, { target: { value: "claude-sonnet-5" } });

  fireEvent.click(document.querySelector("#credential_id")!);
  const opcao = await screen.findByRole("option", { name: /chave da casa/ });
  fireEvent.click(opcao);
}

async function criar() {
  fireEvent.click(screen.getByRole("button", { name: /Create agent/i }));
  await waitFor(() => expect(acoes.criar).toHaveBeenCalled());
}

const RESPOSTAS: Record<string, unknown> = {
  "/api/v1/ai/providers/anthropic/models": { data: { models: [] } },
  "/api/v1/mcp/tools": { data: { tools: [] } },
  "/api/v1/ai/followup-flows": { data: [] },
};
const naoPrevistas: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  acoes.criar.mockResolvedValue({ ok: false, error: "agent_name_taken" });
  vi.stubGlobal("fetch", async (url: string) => {
    if (!(url in RESPOSTAS)) {
      naoPrevistas.push(url);
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify(RESPOSTAS[url]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
});

afterEach(() => {
  const fora = naoPrevistas.splice(0);
  vi.unstubAllGlobals();
  expect(fora, "consulta não prevista no teste").toEqual([]);
});

describe("criar agente com nome que já existe na organização", () => {
  it("a frase aparece no CAMPO de nome, ligada a ele — e não num toast", async () => {
    abrirCriacao();
    await preencherOFormulario("Recepção");
    await criar();

    const frase = await screen.findByTestId("erro-do-nome");
    expect(frase).toHaveTextContent("An agent with this name already exists.");
    // No CAMPO: descrito pelo input, e o input marcado como inválido.
    const campoDoNome = document.getElementById("name")!;
    expect(campoDoNome.getAttribute("aria-describedby")).toBe("erro-do-nome");
    expect(campoDoNome).toHaveAttribute("aria-invalid", "true");
    // A frase nasce DEPOIS de um envio: o leitor de tela precisa ouvi-la.
    expect(frase).toHaveAttribute("role", "alert");
    // Sem toast genérico e sem navegação: nada foi criado. A rede da tela está
    // respondida (ver `RESPOSTAS`), então qualquer `toast.error` aqui é a recusa.
    expect(toast.error, "a recusa do nome virou toast genérico").not.toHaveBeenCalled();
    expect(empurrar).not.toHaveBeenCalled();
  });

  it("digitar no nome apaga a frase — ela era sobre o nome recusado", async () => {
    abrirCriacao();
    await preencherOFormulario("Recepção");
    await criar();
    expect(await screen.findByTestId("erro-do-nome")).toBeInTheDocument();

    fireEvent.change(document.getElementById("name")!, { target: { value: "Recepção 2" } });
    expect(screen.queryByTestId("erro-do-nome")).not.toBeInTheDocument();
    expect(document.getElementById("name")).toHaveAttribute("aria-invalid", "false");
  });

  it("a frase existe em pt (chave), es (dicionário) e en (catálogo)", () => {
    const frase = "An agent with this name already exists.";
    expect(traduzir(frase)).toBe(frase);
    expect(traduzir("Já existe um agente com esse nome.")).toBe(frase);
  });
});
