import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RenameFollowupFlowDialog } from "./RenameFollowupFlowDialog";

const rename = vi.fn();
vi.mock("@/hooks/followup/useFollowupFlow", () => ({
  useRenameFollowupFlow: () => ({ mutate: rename, isPending: false }),
}));

interface MutationOptions {
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
}

function respondsWith(response: (opts: MutationOptions) => void): void {
  rename.mockImplementation((...args: unknown[]) => {
    const opts = args[1] as MutationOptions | undefined;
    if (opts) response(opts);
  });
}

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RenameFollowupFlowDialog
        flowId="fluxo-1"
        flowName="Carrinho abandonado"
        open
        onOpenChange={() => {}}
      />
    </QueryClientProvider>,
  );
}

async function submit(name: string): Promise<HTMLElement> {
  const user = userEvent.setup({ delay: null });
  renderForm();
  const field = screen.getByLabelText("Name");
  await user.clear(field);
  await user.type(field, name);
  await user.click(screen.getByRole("button", { name: "Save" }));
  return field;
}

describe("RenameFollowupFlowDialog — failed PATCH must be visible", () => {
  beforeEach(() => rename.mockReset());

  it("shows the server message and keeps the entered name", async () => {
    respondsWith((opts) => opts.onError?.(new Error("A flow with this name already exists.")));

    const field = await submit("Outro nome");

    expect(await screen.findByRole("alert")).toHaveTextContent("A flow with this name already exists.");
    expect(field).toHaveValue("Outro nome");
  });

  it("shows a human-readable message even when the error has no message", async () => {
    respondsWith((opts) => opts.onError?.(new Error("")));

    await submit("Qualquer coisa");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't rename the flow. Try again.",
    );
  });

  it("does not leave an alert on screen after success", async () => {
    respondsWith((opts) => opts.onSuccess?.());

    await submit("Nome novo");

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
