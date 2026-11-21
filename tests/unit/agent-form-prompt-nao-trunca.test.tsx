import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

const CREDENCIAIS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    provider: "anthropic",
    label: "chave da casa",
    is_active: true,
  },
];
const SESSOES = [
  { id: "22222222-2222-4222-8222-222222222222", label: "WhatsApp da clínica", status: "WORKING" },
];

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="create"
        credentials={CREDENCIAIS as never}
        channelSessions={SESSOES as never}
      />
    </QueryClientProvider>,
  );
  // O campo de instruções é o único textarea em fonte monoespaçada da tela.
  const campos = screen.getAllByRole("textbox");
  const prompt = campos.find(
    (el) => el.tagName === "TEXTAREA" && el.className.includes("font-mono"),
  );
  if (!prompt) throw new Error("não achei o campo de instruções do agente");
  return prompt as HTMLTextAreaElement;
}

describe("editor de instruções do agente", () => {
  it("não declara maxLength — é o atributo que corta a colagem em silêncio", () => {
    const prompt = montar();
    expect(
      prompt.getAttribute("maxlength"),
      "com maxLength o navegador corta o texto colado sem avisar, e o autor publica menos do que escreveu",
    ).toBeNull();
  });

  it("guarda o texto inteiro quando ele passa do limite, em vez de comer o fim", () => {
    const prompt = montar();
    const gigante = "a".repeat(20_500);
    fireEvent.change(prompt, { target: { value: gigante } });
    expect(
      prompt.value.length,
      "o campo comeu o fim do texto — é exatamente assim que um prompt vira 19.999 caracteres",
    ).toBe(20_500);
  });

  it("mostra o tamanho contra o limite enquanto o autor escreve", () => {
    // O aviso que chega ANTES do erro: quem cola um texto grande vê na hora que
    // ele não cabe, em vez de descobrir no salvamento — ou nunca.
    const prompt = montar();
    fireEvent.change(prompt, { target: { value: "a".repeat(20_500) } });
    expect(screen.getByTestId("contador-do-prompt")).toHaveTextContent("20.500/20.000");
  });

  it("recusa o salvamento dizendo quanto passou", () => {
    const prompt = montar();
    fireEvent.change(prompt, { target: { value: "a".repeat(20_500) } });
    fireEvent.click(screen.getByRole("button", { name: /^(save|create)(?: changes| agent)?$/i }));
    expect(
      screen.getByText(/cut 500 to be able to save/i),
      "o aviso precisa dizer QUANTO cortar — sem isso o autor corta no escuro",
    ).toBeInTheDocument();
  });

  it("mede o texto como o servidor mede, sem contar espaço de sobra", () => {
    const prompt = montar();
    fireEvent.change(prompt, { target: { value: "a".repeat(20_000) + "\n\n   " } });
    expect(screen.getByTestId("contador-do-prompt")).toHaveTextContent("20.000/20.000");
    fireEvent.click(screen.getByRole("button", { name: /^(save|create)(?: changes| agent)?$/i }));
    expect(screen.queryByText(/to be able to save/i)).not.toBeInTheDocument();
  });
});
