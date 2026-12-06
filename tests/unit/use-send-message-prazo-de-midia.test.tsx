import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PRAZO_DO_ENVIO_DE_MIDIA_MS, useSendMessage } from "@/hooks/inbox/useSendMessage";
import { MEDIA_TIMEOUT_CAP_MS } from "@/lib/waha/teto-de-midia";

vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const conversation = "44444444-4444-4444-8444-444444444444";


function serverThatDelay(delayMs: number) {
  return vi.fn((url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const t = setTimeout(() => {
        resolve(
          new Response(JSON.stringify({ data: { id: "m1", conversation_id: conversation } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }, delayMs);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(init.signal?.reason);
      });
    }),
  );
}

async function sendWaiting(entry: Record<string, unknown>, delayMs: number) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", serverThatDelay(delayMs));
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useSendMessage(), { wrapper });
  let result: "enviou" | "desistiu" | null = null;
  act(() => {
    hook.result.current
      .mutateAsync({ conversation_id: conversation, ...entry } as never)
      .then(() => { result = "enviou"; }, () => { result = "desistiu"; });
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(delayMs + 1_000); });
  return result;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sending media via inbox: the browser waits for the server", () => {
  it("browser deadline is above server ceiling", () => {
    expect(PRAZO_DO_ENVIO_DE_MIDIA_MS).toBeGreaterThan(MEDIA_TIMEOUT_CAP_MS);
  });

  it("video whose server responds at the ceiling limit arrives as sent, without abort", async () => {
    const result = await sendWaiting(
      {
        type: "video",
        media_storage_path: "org/conv/video.mp4",
        media_mime: "video/mp4",
        media_size_bytes: 40 * 1024 * 1024,
      },
      MEDIA_TIMEOUT_CAP_MS,
    );
    expect(result, "o navegador desistiu antes do servidor e a tela convidaria a reenviar").toBe("enviou");
  });

  it("media by URL also expect", async () => {
    const result = await sendWaiting(
      { type: "image", media_url: "https://exemplo.test/foto.jpg", media_mime: "image/jpeg" },
      40_000,
    );
    expect(result).toBe("enviou");
  });
});
