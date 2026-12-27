import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { translate } from "@/lib/i18n/dicionario";

const rename = vi.hoisted(() => vi.fn());
const close = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/app/ai/agents/_actions", () => ({ renameAgentAction: rename }));

import { toast } from "sonner";
import { RenameAgentDialog } from "@/app/app/ai/agents/_components/RenameAgentDialog";

beforeEach(() => {
  vi.clearAllMocks();
  rename.mockResolvedValue({ ok: false, error: "agent_name_taken" });
});

function open() {


  render(
    <QueryClientProvider client={new QueryClient()}>
      <RenameAgentDialog
        agent={{ id: "agente-1", name: "Sales" } as never}
        open
        onOpenChange={close}
      />
    </QueryClientProvider>,
  );
}

describe("rename to a name that already exists in the organization", () => {
  it("the phrase appears in the field, the dialog remains open with the name entered and there is no toast", async () => {
    open();
    const field = document.getElementById("agent-name") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "Recepção" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));
    await waitFor(() => expect(rename).toHaveBeenCalledWith("agente-1", "Recepção"));

    const phrase = await screen.findByRole("alert");
    expect(phrase).toHaveTextContent("An agent with this name already exists.");
    expect(field.getAttribute("aria-describedby")).toBe(phrase.id);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field.value).toBe("Recepção");
    expect(toast.error).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalledWith(false);

    fireEvent.change(field, { target: { value: "Recepção 2" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("another failure keeps going to toast", async () => {
    rename.mockResolvedValue({ ok: false, error: "internal_error", message: "boom" });
    open();
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("boom"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

it("the Save Draft add-on exists in es (dictionary) and en (catalog)", () => {
  const phrase = "The draft was saved; the agent's name did not change.";
  expect(translate(phrase)).toBe(phrase);
  expect(translate("O rascunho foi salvo; o nome do agente não mudou.")).toBe(phrase);
});
