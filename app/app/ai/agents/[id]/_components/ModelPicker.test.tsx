import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ModelPicker, type ModelOption } from "./ModelPicker";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));

const CATALOGO: ModelOption[] = [
  {
    provider: "openrouter",
    model_id: "deepseek/deepseek-v4.1-flash",
    display_name: "DeepSeek: DeepSeek V4.1 Flash",
    context_window: 1_048_576,
    is_default_for_provider: false,
    input_price_per_million_cents: 5,
    output_price_per_million_cents: 50,
  },
  {
    provider: "openrouter",
    model_id: "openai/gpt-6-luna",
    display_name: "OpenAI: GPT-6 Luna",
    context_window: 1_050_000,
    is_default_for_provider: false,
    input_price_per_million_cents: 10,
    output_price_per_million_cents: 50,
  },
  {
    provider: "openrouter",
    model_id: "acme/sem-preco",
    display_name: "Acme: Sem Preço",
    context_window: null,
    is_default_for_provider: false,
    input_price_per_million_cents: null,
    output_price_per_million_cents: null,
  },
  {
    provider: "openrouter",
    model_id: "acme/de-graca:free",
    display_name: "Acme: De Graça",
    context_window: null,
    is_default_for_provider: false,
    input_price_per_million_cents: 0,
    output_price_per_million_cents: 0,
  },
];

function renderList(value: string, onChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ModelPicker provider="openrouter" value={value} onChange={onChange} id="modelo" />
    </QueryClientProvider>,
  );
  return onChange;
}

async function open() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("combobox"));
  return user;
}

describe("ModelPicker — search, price and saved model", () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { models: CATALOGO } } as never);
  });

  it("filters the list by typed input, ignoring case and accents", async () => {
    renderList("");
    const user = await open();
    expect(screen.getAllByRole("option")).toHaveLength(4);

    await user.type(screen.getByRole("textbox", { name: "Search model" }), "LUNA");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("OpenAI: GPT-6 Luna");
  });

  it("also matches by identifier, not just display name", async () => {
    renderList("");
    const user = await open();

    await user.type(screen.getByRole("textbox", { name: "Search model" }), "deepseek-v4");

    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("says when nothing matches instead of showing a blank list", async () => {
    renderList("");
    const user = await open();

    await user.type(screen.getByRole("textbox", { name: "Search model" }), "zzzz");

    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No model found")).toBeInTheDocument();
  });

  it("Enter in search selects the first result and closes the list", async () => {
    const onChange = renderList("");
    const user = await open();

    await user.type(screen.getByRole("textbox", { name: "Search model" }), "luna{Enter}");

    expect(onChange).toHaveBeenCalledWith("openai/gpt-6-luna", { contextWindow: 1_050_000 });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("each model's '$' shows input and output cost per million tokens in dollars", async () => {
    renderList("");
    await open();

    const luna = screen
      .getAllByRole("option")
      .find((o) => within(o).queryByText(/GPT-6 Luna/))!;
    const icon = within(luna).getByTestId("preco-do-modelo");

    const label = (icon.getAttribute("aria-label") ?? "").replace(/ /g, " ");
    expect(label).toContain("Price per 1 million tokens");
    expect(label).toContain("Entrada US$ 0,10");
    expect(label).toContain("Saída US$ 0,50");
  });

  it("hovering over '$' shows the cost", async () => {
    renderList("");
    const user = await open();
    const luna = screen
      .getAllByRole("option")
      .find((o) => within(o).queryByText(/GPT-6 Luna/))!;

    await user.hover(within(luna).getByTestId("preco-do-modelo"));

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent?.replace(/ /g, " ")).toMatch(/Entrada: US\$ 0,10/);
    expect(tooltip.textContent?.replace(/ /g, " ")).toMatch(/Saída: US\$ 0,50/);
  });

  it("unknown price says 'not provided' and zero says 'Free' — they are distinct", async () => {
    renderList("");
    await open();
    const options = screen.getAllByRole("option");
    const labelFor = (name: RegExp) =>
      within(options.find((o) => within(o).queryByText(name))!)
        .getByTestId("preco-do-modelo")
        .getAttribute("aria-label");

    expect(labelFor(/Sem Preço/)).toContain("Price not provided");
    expect(labelFor(/Sem Preço/)).not.toContain("Free");
    expect(labelFor(/De Graça/)).toContain("Free");
  });

  it("a saved model no longer offered in the list (:batch) stays visible and explains why", async () => {
    renderList("openai/gpt-6-luna:batch");

    const trigger = await screen.findByRole("combobox");
    await waitFor(() => expect(trigger).toHaveTextContent("openai/gpt-6-luna:batch"));
    expect(screen.getByRole("alert")).toHaveTextContent(/This model is the batch variant and doesn't reply in chat\./);
  });

  it("a normally saved model does not trigger the batch notice", async () => {
    renderList("openai/gpt-6-luna");

    const trigger = await screen.findByRole("combobox");
    // First "Loading…" (never the raw ID), then the display name.
    expect(trigger).toHaveTextContent("Loading…");
    await waitFor(() => expect(trigger).toHaveTextContent("OpenAI: GPT-6 Luna"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
