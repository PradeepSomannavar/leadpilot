import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NewFlowDialog } from "./NewFlowDialog";

const create = vi.fn();
vi.mock("@/hooks/followup/useFollowupFlows", () => ({
  useCreateFollowupFlow: () => ({ mutate: create, isPending: false }),
}));

interface MutationOptions {
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
}

function respondsWith(response: (opts: MutationOptions) => void): void {
  create.mockImplementation((...args: unknown[]) => {
    const opts = args[1] as MutationOptions | undefined;
    if (opts) response(opts);
  });
}

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NewFlowDialog open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
}

async function fillAndSubmit(name: string): Promise<HTMLElement> {
  const user = userEvent.setup({ delay: null });
  renderForm();
  const field = screen.getByLabelText("Name");
  await user.type(field, name);
  await user.click(screen.getByRole("button", { name: "Create flow" }));
  return field;
}

describe("NewFlowDialog — failed POST must be visible", () => {
  beforeEach(() => create.mockReset());

  it("shows the server message and keeps the entered name", async () => {
    respondsWith((opts) => opts.onError?.(new Error("Já existe um fluxo com esse nome.")));

    const field = await fillAndSubmit("Recuperação de carrinho");

    expect(await screen.findByRole("alert")).toHaveTextContent("Já existe um fluxo com esse nome.");
    // Closing or clearing here would force retyping — the error is from the server, not the text.
    expect(field).toHaveValue("Recuperação de carrinho");
  });

  it("shows a human-readable message even when the error has no message", async () => {
    respondsWith((opts) => opts.onError?.(new Error("")));

    await fillAndSubmit("Qualquer coisa");

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't create the flow. Try again.");
  });

  it("does not leave an alert on screen after success", async () => {
    respondsWith((opts) => opts.onSuccess?.());

    await fillAndSubmit("Fluxo bom");

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
