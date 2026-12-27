import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { ImportFlowDialog } from "./ImportFlowDialog";

const importFlow = vi.fn();
vi.mock("@/hooks/followup/useFollowupFlows", () => ({
  useImportFollowupFlow: () => ({ mutate: importFlow, isPending: false }),
}));

interface ResponseOptions {
  onSuccess?: (data: unknown) => void;
  onError?: (error: unknown) => void;
}

function respondsWith(response: (opts: ResponseOptions) => void): void {
  importFlow.mockImplementation((...args: unknown[]) => {
    const opts = args[1] as ResponseOptions | undefined;
    if (opts) response(opts);
  });
}

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ImportFlowDialog open onOpenChange={() => {}} baseHref="/app/ai/followups" />
    </QueryClientProvider>,
  );
}

async function pasteAndImport(text: string) {
  const user = userEvent.setup({ delay: null });
  renderForm();
  // Use `fireEvent.change`, not `user.type`: userEvent interprets `{` as a special key.
  fireEvent.change(screen.getByLabelText("Or paste the file contents"), {
    target: { value: text },
  });
  await user.click(screen.getByRole("button", { name: "Import" }));
}

describe("ImportFlowDialog", () => {
  beforeEach(() => importFlow.mockReset());

  it("rejects malformed JSON in the UI without calling the server", async () => {
    await pasteAndImport("{ isto não é json");
    expect(await screen.findByRole("alert")).toHaveTextContent("The content is not valid JSON.");
    expect(importFlow).not.toHaveBeenCalled();
  });

  it("lists each file issue with its path to the field", async () => {
    respondsWith((opts) =>
      opts.onError?.(
        new ApiError(
          422,
          "invalid_flow_file",
          { problemas: ["flow.graph.nodes.1.config.duration_ms: muito pequeno"] },
          "r1",
          "The file is not a valid flow. Check the items below and try again.",
        ),
      ),
    );
    await pasteAndImport('{"flow":{}}');
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The file is not a valid flow.");
    expect(alert).toHaveTextContent("flow.graph.nodes.1.config.duration_ms: muito pequeno");
  });

  it("after import, separates blockers from adjustments and links to the flow", async () => {
    respondsWith((opts) =>
      opts.onSuccess?.({
        flow: { id: "f1", name: "Retomada (importado)" },
        pendencias: [
          {
            codigo: "etapa_nao_encontrada",
            bloqueia: true,
            no: { id: "m1", label: "Move" },
            referencia: "Proposta · Vendas",
          },
          { codigo: "responsavel_trocado", bloqueia: false, no: { id: "t1", label: "Turn on" } },
        ],
      }),
    );
    await pasteAndImport('{"flow":{}}');
    expect(await screen.findByText("Retomada (importado)")).toBeInTheDocument();
    expect(screen.getByText("Fix before publishing:")).toBeInTheDocument();
    expect(screen.getByText(/«Move»: the stage does not exist in this account/)).toHaveTextContent(
      "(Proposta · Vendas)",
    );
    expect(screen.getByText("Adjusted automatically:")).toBeInTheDocument();
    expect(
      screen.getByText(/«Turn on»: the task's assignee is not from this account/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the flow" })).toHaveAttribute(
      "href",
      "/app/ai/followups/f1",
    );
  });

  it("includes the entered name and omits the field when blank", async () => {
    const user = userEvent.setup({ delay: null });
    renderForm();
    fireEvent.change(screen.getByLabelText("Or paste the file contents"), {
      target: { value: '{"a":1}' },
    });
    await user.type(screen.getByLabelText("Name (optional)"), "Clínica B");
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(importFlow.mock.calls[0]![0]).toEqual({ file: { a: 1 }, name: "Clínica B" });
  });
});
