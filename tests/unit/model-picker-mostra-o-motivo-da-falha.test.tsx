import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ModelPicker, type Provider } from "@/app/app/ai/agents/[id]/_components/ModelPicker";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn() },
}));

function renderLocal(provider: Provider) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ModelPicker id="model" provider={provider} value="" onChange={() => {}} />
    </QueryClientProvider>,
  );
}

describe("model selector shows why the list didn't come", () => {
  it("502 signature: shows that the account is still connected and why, and keeps the field free", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(
      new ApiError(502, "internal_error", { motivo: "http_403" }, "req-1", "frase do servidor"),
    );
    renderLocal("openai-assinatura");

    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("The account is still connected; try again or reconnect it in AI › Credentials.");
    expect(notice.textContent).toContain("(http_403)");
    expect(screen.getByRole("textbox", { name: "Model" })).toBeTruthy();
  });

  it("Subscription 409: asks to connect to AI › Credentials", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(
      new ApiError(409, "credential_invalid", undefined, "req-2", "frase do servidor"),
    );
    renderLocal("openai-assinatura");

    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("Connect the ChatGPT subscription in AI › Credentials to list the models.");
  });

  it("failure of another provider: warns without mentioning subscription", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(
      new ApiError(500, "internal_error", undefined, "req-3", "Error listing models."),
    );
    renderLocal("openrouter");

    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("Couldn't load the model list.");
    expect(notice.textContent).not.toContain("assinatura");
  });

  it("empty list without error shows no warning", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { models: [] } });
    renderLocal("openrouter");

    await screen.findByRole("textbox", { name: "Model" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
