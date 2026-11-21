import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useEncaminharMensagem } from "@/hooks/inbox/useEncaminharMensagem";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { post } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) },
}));

const MSG = "22222222-2222-4222-8222-222222222222";
const DESTINO_A = "44444444-4444-4444-8444-444444444444";
const DESTINO_B = "55555555-5555-4555-8555-555555555555";

const qc = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

/** A chave que a N-ésima chamada levou no `Idempotency-Key`. */
function chaveDa(n: number): string {
  return (post.mock.calls[n]?.[2] as { idempotencyKey?: string } | undefined)?.idempotencyKey ?? "";
}

const vars = { id: MSG, conversationIdDestino: DESTINO_A };

beforeEach(() => {
  post.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
});

describe("encaminhar: a chave de idempotência é estável POR INTENÇÃO", () => {
  it("o segundo clique de um duplo clique não vira um segundo POST", async () => {
    let responder!: (valor: unknown) => void;
    post.mockImplementation(() => new Promise((resolve) => (responder = resolve)));

    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
      result.current.mutate(vars);
      await Promise.resolve();
    });

    // UM POST, e ele levou chave: é a mesma intenção (mensagem + destino).
    expect(post).toHaveBeenCalledTimes(1);
    expect(chaveDa(0)).toBeTruthy();

    await act(async () => {
      responder({ data: { status: "sent" } });
    });

    // A barreira é da intenção EM VOO, não um cadeado: concluído o primeiro, um
    // encaminhamento deliberado (mesma mensagem, mesmo destino) sai de novo.
    post.mockResolvedValue({ data: { status: "sent" } });
    await act(async () => {
      result.current.mutate(vars);
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("repetir a MESMA intenção depois de uma falha reusa a chave (retentativa idempotente)", async () => {
    post.mockRejectedValueOnce(new Error("rede caiu"));
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });
    post.mockResolvedValueOnce({ data: { status: "sent" } });
    await act(async () => {
      result.current.mutate(vars);
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(chaveDa(0)).toBeTruthy();
    // A primeira tentativa pode ter CHEGADO ao servidor: repetir com a mesma
    // chave é o que faz o `comIdempotencia` da rota reconhecer a repetição.
    expect(chaveDa(1)).toBe(chaveDa(0));
  });

  it("trocar o DESTINO depois de uma falha NÃO reusa a chave (seria conflito no servidor)", async () => {
    post.mockRejectedValueOnce(new Error("rede caiu"));
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });
    post.mockResolvedValueOnce({ data: { status: "sent" } });
    await act(async () => {
      result.current.mutate({ id: MSG, conversationIdDestino: DESTINO_B });
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(chaveDa(1)).not.toBe(""); 
    expect(chaveDa(1)).not.toBe(chaveDa(0));
  });

  it("diálogo fechado zera a intenção: a mesma dupla ganha chave nova", async () => {
    post.mockResolvedValue({ data: { status: "sent" } });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });
    await act(async () => {
      result.current.limparIntencao();
    });
    await act(async () => {
      result.current.mutate(vars);
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(chaveDa(1)).not.toBe(chaveDa(0));
  });
});

describe("encaminhar: o toast diz a verdade sobre o desfecho", () => {
  it("envio FALHOU (201 com status failed): toast de erro com o motivo, sem toast verde", async () => {
    post.mockResolvedValueOnce({
      data: { status: "failed", error_code: "waha_error", error_message: null },
    });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]![0]).toBe(
      "Couldn't forward: We couldn't reach the WhatsApp service. Check that it's up and running.",
    );
  });

  it("a frase nossa do código vence o texto gravado, sem falar de automação", async () => {
    post.mockResolvedValueOnce({
      data: {
        status: "failed", error_code: "channel_archived",
        error_message: "texto que o envio gravou",
      },
    });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]![0]).toBe(
      "Couldn't forward: This number was removed from the Connections Center.",
    );
    expect(toastError.mock.calls[0]![0]).not.toContain("automation");
  });

  // O texto livre do TRANSPORTE pode trazer o endereço interno do serviço: com
  // frase própria no código, vale a frase; sem ela, a genérica.
  it.each([
    ["waha_error", "Couldn't forward: We couldn't reach the WhatsApp service. Check that it's up and running."],
    ["codigo_sem_frase", "Couldn't forward: This message couldn't be sent."],
  ])("o texto cru do canal não chega ao toast (%s)", async (error_code, esperado) => {
    post.mockResolvedValueOnce({
      data: {
        status: "failed", error_code,
        error_message: "fetch failed http://servico-interno:3000/api/sendText",
      },
    });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0]![0]).toBe(esperado);
  });

  it("envio ENTREGUE: toast de sucesso, sem toast de erro", async () => {
    post.mockResolvedValueOnce({ data: { status: "sent" } });
    const { result } = renderHook(() => useEncaminharMensagem(), { wrapper });

    await act(async () => {
      result.current.mutate(vars);
    });

    expect(toastSuccess).toHaveBeenCalledWith("Message forwarded.");
    expect(toastError).not.toHaveBeenCalled();
  });
});
