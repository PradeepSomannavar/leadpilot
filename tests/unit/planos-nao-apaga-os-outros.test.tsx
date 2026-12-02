import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));

import { apiClient } from "@/lib/api/client";
import { PlanosDeTarefa } from "@/app/app/tasks/planos/_client";

function plan(id: string, name: string) {
  return {
    id,
    nome: name,
    descricao: null,
    passos: [
      {
        ordem: 1,
        titulo: "Turn on",
        descricao: null,
        vence_em_dias: 1,
        prioridade: "medium" as const,
        atribuir_a: "dono_do_lead" as const,
      },
    ],
  };
}

function build() {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={customer}>
      <PlanosDeTarefa />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.patch).mockReset();
  vi.mocked(apiClient.patch).mockResolvedValue({ data: { planos: [] } } as never);
});
afterEach(() => cleanup());

describe("Tasks › Plans does not record a list that the screen has not read", () => {
  it("with the reading failing, it doesn't allow a plan to be created — and warns instead of saying 'no plan'", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error("falha de rede"));
    build();

    await screen.findByText(/Couldn't load the plans\./);
    expect(screen.queryByText("No plans registered yet.")).toBeNull();

    const newValue = screen.getByRole("button", { name: "New plan" });
    expect(newValue).toBeDisabled();


    fireEvent.click(newValue);
    expect(screen.queryByLabelText("Plan name")).toBeNull();
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("with reading still in progress, 'New plan' is deactivated", async () => {
    vi.mocked(apiClient.get).mockReturnValue(new Promise(() => undefined) as never);
    build();

    expect(screen.getByRole("button", { name: "New plan" })).toBeDisabled();
  });

  it("control: with the list read, deleting one plan preserves the other", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { planos: [plan("a", "Plano A"), plan("b", "Plano B")] },
    } as never);
    build();

    await screen.findByText("Plano A");
    expect(screen.getByRole("button", { name: "New plan" })).toBeEnabled();

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
    const [, body] = vi.mocked(apiClient.patch).mock.calls[0]!;
    expect((body as { planos: Array<{ id: string }> }).planos.map((p) => p.id)).toEqual(["b"]);
  });
});
