import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const network = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: network }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { VozDoAgente } from "@/app/app/ai/agents/[id]/_components/VozDoAgente";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

function postponed<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((response, rej) => {
    resolve = response;
    reject = rej;
  });
  return { promessa: promise, resolver: resolve, rejeitar: reject };
}

const window = globalThis.window;
afterEach(() => {
  Reflect.set(globalThis, "window", window);
});

async function answerAfterOfDesmontar(arrive: (g: ReturnType<typeof postponed<unknown>>) => void) {
  const get = postponed<unknown>();
  network.get.mockReturnValueOnce(get.promessa);
  const rejections: unknown[] = [];
  const coletar = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", coletar);
  try {
    const { unmount } = render(<VozDoAgente agentId="44444444-4444-4444-8444-444444444444" />);
    expect(network.get).toHaveBeenCalledWith("/api/v1/ai/voz");
    unmount();
    Reflect.deleteProperty(globalThis, "window");
    arrive(get);

    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  } finally {
    process.off("unhandledRejection", coletar);
  }
  return rejections;
}

describe("VozDoAgente after dismantling (verify 1.108.0)", () => {
  it("successful response that arrives after disassembly does not become untreated rejection", async () => {
    const rejections = await answerAfterOfDesmontar((g) =>
      g.resolver({ data: { voiceId: "voz-org", vozesDisponiveis: ["voz-org", "outra"] } }),
    );
    expect(rejections.map(String)).toEqual([]);
  });

  it("failure that arrives after disassembly also does not", async () => {
    const rejections = await answerAfterOfDesmontar((g) => g.rejeitar(new Error("rede caiu")));
    expect(rejections.map(String)).toEqual([]);
  });

  it("the answer that arrives BEFORE dismantling continues to fill the card", async () => {
    network.get.mockReturnValueOnce(
      Promise.resolve({ data: { voiceId: "voz-org", vozesDisponiveis: ["voz-a"] } }),
    );
    const { unmount } = render(
      <IdiomaProvider locale="pt-BR">
        <VozDoAgente agentId="44444444-4444-4444-8444-444444444444" />
      </IdiomaProvider>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(document.querySelector('[data-testid="voz-do-agente"]')).not.toBeNull();
    unmount();
  });
});
