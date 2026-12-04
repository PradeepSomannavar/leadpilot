import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useUser: () => ({ id: "u-eu" }) }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ isSuccess: true, data: [] }),
}));

import { TarefasDaDemanda } from "@/components/inbox/TarefasDaDemanda";

const fetchSpy = vi.fn(async (urlLocal: string) =>
  new Response(JSON.stringify({ data: { tasks: [] } }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }),
);
const searchesOfTasks = () =>
  fetchSpy.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/api/v1/tasks"));

function withCustomer(client: QueryClient) {
  return function Envolve({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => {
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});

describe("contact tasks in the dashboard (#4630)", () => {
  it("⭐ just one search, by contact, and it is not repeated with each render", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(<TarefasDaDemanda demandaId={null} contactId="c-1" podeEditar />, {
      wrapper: withCustomer(client),
    });
    await waitFor(() => expect(screen.getByText(/No tasks for this contact\./)).toBeTruthy());

    for (let i = 0; i < 3; i++) {
      rerender(<TarefasDaDemanda demandaId={null} contactId="c-1" podeEditar />);
    }
    await new Promise((r) => setTimeout(r, 20));

    expect(searchesOfTasks()).toEqual(["/api/v1/tasks?contact_id=c-1&aberto=true"]);
  });

  it("with current demand, the search is for demand — and it continues to be one", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<TarefasDaDemanda demandaId="d-1" contactId="c-1" podeEditar />, { wrapper: withCustomer(client) });
    await waitFor(() => expect(searchesOfTasks()).toHaveLength(1));
    expect(searchesOfTasks()[0]).toBe("/api/v1/tasks?demanda_id=d-1&aberto=true");
  });

  it("⭐ conversation without contact and without demand does not seek anything", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<TarefasDaDemanda demandaId={null} contactId={null} podeEditar />, {
      wrapper: withCustomer(client),
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.firstChild).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
