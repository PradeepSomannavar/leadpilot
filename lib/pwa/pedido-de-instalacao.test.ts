import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { pedirInstalacao, usePedidoDeInstalacao } from "./pedido-de-instalacao";

function requestFake() {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  const prompt = vi.fn().mockResolvedValue(undefined);
  Object.assign(event, { prompt });
  return { evento: event, prompt };
}

describe("Browser installation prompt", () => {
  it("Stores the prompt without hiding the browser suggestion and uses it once", async () => {
    const { result } = renderHook(() => usePedidoDeInstalacao());
    expect(result.current).toBe(false);
    const { evento: eventLocal, prompt } = requestFake();
    act(() => {
      window.dispatchEvent(eventLocal);
    });
    expect(eventLocal.defaultPrevented).toBe(false);
    expect(result.current).toBe(true);
    await act(async () => {
      await pedirInstalacao();
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);
  });

  it("Disappears after installation", () => {
    const { result } = renderHook(() => usePedidoDeInstalacao());
    act(() => {
      window.dispatchEvent(requestFake().evento);
    });
    expect(result.current).toBe(true);
    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    expect(result.current).toBe(false);
  });
});
