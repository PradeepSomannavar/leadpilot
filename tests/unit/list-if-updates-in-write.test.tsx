import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { useCreateLead } from "@/hooks/kanban/useCreateLead";
import { usePaginatedLeads } from "@/hooks/kanban/useLeadsPaginados";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";

const PIPELINE = "p-1";
let titulo = "Antes";

function pagesRequests() {
  return api.get.mock.calls.filter(([url]) =>
    String(url).startsWith(`/api/v1/pipelines/${PIPELINE}/leads?page=1`),
  ).length;
}

function build<T>(hook: () => T) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return renderHook(hook, { wrapper });
}

beforeEach(() => {
  titulo = "Antes";
  api.get.mockReset();
  api.post.mockReset();
  api.patch.mockReset();
  api.get.mockImplementation(async () => ({
    data: [{ id: "l-1", title: titulo }],
    meta: { page: 1, per_page: 50, has_more: false },
  }));
});

describe("the List is updated after writing to the funnel", () => {
  it("New Lead with the List open asks for page 1 again", async () => {
    api.post.mockResolvedValue({ data: { id: "l-2" } });
    const { result } = build(() => ({
      lista: usePaginatedLeads(PIPELINE, 1),
      criar: useCreateLead(PIPELINE),
    }));
    await waitFor(() => expect(result.current.lista.isSuccess).toBe(true));
    expect(pagesRequests()).toBe(1);

    await act(async () => {
      await result.current.criar.mutateAsync({ title: "New" } as never);
    });

    await waitFor(() => expect(pagesRequests()).toBe(2));
  });

  it("editing from the open tab in the List brings the new value without reloading", async () => {
    api.patch.mockImplementation(async () => {
      titulo = "Depois";
      return { data: { id: "l-1", title: "Depois" } };
    });
    const { result } = build(() => ({
      lista: usePaginatedLeads(PIPELINE, 1),
      editar: useEditLead(PIPELINE),
    }));
    await waitFor(() => expect(result.current.lista.data?.leads[0]?.title).toBe("Antes"));

    await act(async () => {
      await result.current.editar.mutateAsync({ leadId: "l-1", patch: { title: "Depois" } });
    });

    await waitFor(() => expect(result.current.lista.data?.leads[0]?.title).toBe("Depois"));
    expect(pagesRequests()).toBe(2);
  });
});
