import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ModelPicker } from "@/app/app/ai/agents/[id]/_components/ModelPicker";

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: { models: [] } })),
  },
}));

describe("agent model selector", () => {
  it("accepts manual identifier when provider catalog is empty", async () => {
    const onChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    function SelectorControlled() {
      const [model, setModel] = useState("");
      return (
        <ModelPicker
          id="model"
          provider="openrouter"
          value={model}
          onChange={(modelId, context) => {
            setModel(modelId);
            onChange(modelId, context);
          }}
        />
      );
    }

    render(
      <QueryClientProvider client={client}>
        <SelectorControlled />
      </QueryClientProvider>,
    );

    const field = await screen.findByRole("textbox", { name: "Model" });
    await userEvent.type(field, "inclusionai/ling-3.0-flash-fin:free");

    expect(onChange).toHaveBeenLastCalledWith("inclusionai/ling-3.0-flash-fin:free", {
      contextWindow: null,
    });
  });
});
