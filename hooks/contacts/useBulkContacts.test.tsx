import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";

import { useBulkContacts, type RelatorioDoLote } from "./useBulkContacts";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn() } }));

function report(completed: number, refused: number): { data: RelatorioDoLote } {
  const results = [
    ...Array.from({ length: completed }, (_, i) => ({ id: `f-${i}`, feito: true })),
    ...Array.from({ length: refused }, (_, i) => ({ id: `r-${i}`, feito: false, motivo: "Fora." })),
  ];
  return {
    data: { acao: "tag", teto: 100, total: completed + refused, feitos: completed, recusados: refused, resultados: results },
  };
}

async function run(completed: number, refused: number) {
  vi.mocked(apiClient.post).mockResolvedValueOnce(report(completed, refused));
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useBulkContacts(), { wrapper });
  result.current.mutate({ ids: ["x"], action: "tag", op: "add", tag: "vip" });
  await waitFor(() => expect(toast.warning).toHaveBeenCalled());
  return vi.mocked(toast.warning).mock.calls[0]?.[0];
}

beforeEach(() => vi.clearAllMocks());

describe("partial batch toast", () => {
  it("1 and 1: singular on both sides", async () => {
    expect(await run(1, 1)).toBe("1 updated, 1 rejected.");
  });

  it("2 and 3: plural on both sides", async () => {
    expect(await run(2, 3)).toBe("2 updated, 3 rejected.");
  });

  it("0 and 1: zero uses plural", async () => {
    expect(await run(0, 1)).toBe("0 updated, 1 rejected.");
  });
});
