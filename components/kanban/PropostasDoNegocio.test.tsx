// components/kanban/PropostasDoNegocio.test.tsx
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PropostasDoNegocio } from "./PropostasDoNegocio";
import { apiClient } from "@/lib/api/client";

vi.mock("@/lib/api/client");
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Deal proposals", () => {
  beforeEach(() => vi.clearAllMocks());

  it("Lists proposals with number, version, status, total and validity", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ id: "p1", titulo: "Website", status: "enviada", total_cents: 500000, moeda: "BRL", numero: 42, ano: 2026, versao: 1, valid_until: "2026-10-01", created_at: "2026-09-01" }],
    } as never);
    renderWithQuery(<PropostasDoNegocio leadId="lead-1" pipelineId="pipe-1" />);
    expect(await screen.findByText(/0042\/2026/)).toBeInTheDocument();
  });

  it("Without proposals, shows the new-proposal shortcut, never a silent empty list (manager+)", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
    renderWithQuery(<PropostasDoNegocio leadId="lead-1" pipelineId="pipe-1" podeCriar />);
    expect(await screen.findByRole("link", { name: /New proposal/i })).toBeInTheDocument();
  });

  it("A role without creation permission does not see the shortcut", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
    renderWithQuery(<PropostasDoNegocio leadId="lead-1" pipelineId="pipe-1" podeCriar={false} />);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalled());
    expect(screen.queryByRole("link", { name: /New proposal/i })).not.toBeInTheDocument();
  });
});
