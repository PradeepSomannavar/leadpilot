import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/actions/onboarding/chaveDaIa", () => ({ salvarChaveDaIa: vi.fn() }));

import { AgentForm, provedorInicial } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import { InteligenciaDele } from "@/app/onboarding/setup-ai/_inteligencia";
import { IDS_DE_PROVEDOR, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";

const LABEL = "OpenAI through the subscription (ChatGPT)";
const WITH_SHE: readonly string[] = IDS_DE_PROVEDOR;
const WITHOUT_SHE: readonly string[] = IDS_DE_PROVEDOR.filter((id) => id !== PROVEDOR_POR_ASSINATURA);

async function optionsOfEditor(provedoresOffered?: readonly string[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="create"
        credentials={[] as never}
        channelSessions={[] as never}
        provedoresOferecidos={provedoresOffered}
      />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(container.querySelector("#provider") as HTMLElement);
  const list = await screen.findByRole("listbox");
  return within(list)
    .getAllByRole("option")
    .map((o) => o.textContent);
}

function optionsOfOnboarding() {
  const { container } = render(
    <InteligenciaDele
      inicial={{ origem: "nenhuma", provedor: "anthropic", rotulo: "Anthropic (Claude)", final: null }}
    />,
  );
  const select = container.querySelector("#provedor_da_ia") as HTMLSelectElement;
  return Array.from(select.options).map((o) => o.textContent);
}

describe("agent editor", () => {
  it("module off: subscription is not offered, others are", async () => {
    const options = await optionsOfEditor(WITHOUT_SHE);
    expect(options).not.toContain(LABEL);
    expect(options).toContain("Anthropic (Claude)");
  });

  it("without server list: failure closed, without signature", async () => {
    expect(await optionsOfEditor(undefined)).not.toContain(LABEL);
  });

  it("module connected: signature appears, as before", async () => {
    expect(await optionsOfEditor(WITH_SHE)).toContain(LABEL);
  });

  it("the new agent does not inherit the signature by default with the module turned off", () => {
    expect(provedorInicial(PROVEDOR_POR_ASSINATURA, WITHOUT_SHE)).toBe("anthropic");
    expect(provedorInicial(PROVEDOR_POR_ASSINATURA)).toBe("anthropic");
    expect(provedorInicial(PROVEDOR_POR_ASSINATURA, WITH_SHE)).toBe(PROVEDOR_POR_ASSINATURA);
  });
});



describe("onboarding — his brain", () => {
  it("subscription is never offered in the key paste field; the others yes", () => {
    const options = optionsOfOnboarding();
    expect(options).not.toContain(LABEL);
    expect(options).toContain("Anthropic (Claude)");
  });
});
