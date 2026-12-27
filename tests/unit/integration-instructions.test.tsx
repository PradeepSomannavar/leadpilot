import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const copy = vi.fn(async () => true);
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: () => copy() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { IntegrationTarget } from "@/components/connections/IntegrationInstructions";

describe("ToIntegrate — non-secret connection data", () => {
  it("shows filled fields and hides empty ones", () => {
    render(
      <IntegrationTarget
        campos={[
          { rotulo: "API endpoint", valor: "https://graph.facebook.com/v22.0" },
          { rotulo: "Number", valor: null },
        ]}
        ajuda={<p>onde obter o token</p>}
      />,
    );
    expect(screen.getByText("https://graph.facebook.com/v22.0")).toBeInTheDocument();

    expect(screen.queryByText("Number")).not.toBeInTheDocument();
  });

  it("copies the data filled in when clicking", async () => {
    render(
      <IntegrationTarget
        campos={[{ rotulo: "API endpoint", valor: "https://exemplo.test/api" }]}
        ajuda={<p>ajuda</p>}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy data" }));
    await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
  });

  it("no data, no copying offered and help remains accessible", () => {
    render(<IntegrationTarget campos={[]} ajuda={<p>ajuda</p>} />);
    expect(screen.queryByRole("button", { name: "Copy data" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Where to get the token" })).toBeInTheDocument();
  });

  it("shows webhook warning when passed", () => {
    render(
      <IntegrationTarget
        campos={[]}
        ajuda={<p>ajuda</p>}
        aviso={<>A number has a single webhook.</>}
      />,
    );
    expect(screen.getByText(/number has a single webhook/i)).toBeInTheDocument();
  });
});
