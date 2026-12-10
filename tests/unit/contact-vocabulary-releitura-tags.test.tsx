import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const CONTACT = "c-1";
let qc: QueryClient;
let invalidadas: unknown[][];

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  patch.mockReset();
  patch.mockResolvedValue({ data: { id: CONTACT, tags: ["vip"] } });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidadas = [];
  vi.spyOn(qc, "invalidateQueries").mockImplementation((filter) => {
    invalidadas.push((filter as { queryKey: unknown[] }).queryKey);
    return Promise.resolve();
  });
});

describe("useUpdateContact", () => {
  it("have the tag vocabulary reread after recording", async () => {
    const { result } = renderHook(() => useUpdateContact(CONTACT), { wrapper });

    await act(() => result.current.mutateAsync({ tags: ["vip"] }));



    expect(invalidadas).toContainEqual(["contact-tag-vocabulary"]);
  });

  it("continues to invalidate the contact, list and conversations", async () => {
    const { result } = renderHook(() => useUpdateContact(CONTACT), { wrapper });

    await act(() => result.current.mutateAsync({ tags: ["vip"] }));

    expect(invalidadas).toContainEqual(["contact", CONTACT]);
    expect(invalidadas).toContainEqual(["contacts"]);
    expect(invalidadas).toContainEqual(["conversations"]);
  });
});
