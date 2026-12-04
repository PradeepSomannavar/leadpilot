import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { post, toast } = vi.hoisted(() => ({
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: (...a: unknown[]) => post(...a) } }));
vi.mock("sonner", () => ({ toast }));

import { useReactivateTenant } from "./useReactivateTenant";
import { useSuspendTenant } from "./useSuspendTenant";

function build<T>(hook: () => T) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return renderHook(hook, { wrapper });
}

const REQUEST = { id: "org-1", reason: "Motivo com mais de dez letras" };

beforeEach(() => vi.clearAllMocks());

describe("suspend", () => {
  it("changed:true → success", async () => {
    post.mockResolvedValue({ data: { changed: true } });
    const { result } = build(useSuspendTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.success).toHaveBeenCalledWith("Tenant suspended successfully");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("changed:false ja_suspensa → info with the reason, never success", async () => {
    post.mockResolvedValue({ data: { changed: false, motivo: "ja_suspensa" } });
    const { result } = build(useSuspendTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("Nothing changed", {
      description: "This company was already suspended.",
    });
  });

  it("changed:false org_encerrada → info with the reason", async () => {
    post.mockResolvedValue({ data: { changed: false, motivo: "org_encerrada" } });
    const { result } = build(useSuspendTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.info).toHaveBeenCalledWith("Nothing changed", {
      description: "This company was closed or anonymized and no longer operates.",
    });
  });
});

describe("reactivate", () => {
  it("changed:true → success", async () => {
    post.mockResolvedValue({ data: { changed: true } });
    const { result } = build(useReactivateTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.success).toHaveBeenCalledWith("Tenant reactivated successfully");
  });

  it("changed:false nao_suspensa → info with the reason, never success", async () => {
    post.mockResolvedValue({ data: { changed: false, motivo: "nao_suspensa" } });
    const { result } = build(useReactivateTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("Nothing changed", {
      description: "This company was not suspended.",
    });
  });

  it("changed:false suspensao_de_cobranca → points to extending the deadline or exempting", async () => {
    post.mockResolvedValue({ data: { changed: false, motivo: "suspensao_de_cobranca" } });
    const { result } = build(useReactivateTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.info).toHaveBeenCalledWith("Nothing changed", {
      description: "This suspension is for non-payment. Use Grant extension or Make exempt.",
    });
  });

  it("unknown reason → info without an invented description", async () => {
    post.mockResolvedValue({ data: { changed: false, motivo: "algo_futuro" } });
    const { result } = build(useReactivateTenant);
    await act(async () => { await result.current.mutateAsync(REQUEST); });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("Nothing changed", { description: undefined });
  });
});
