import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const createLead = vi.fn();
vi.mock("@/hooks/kanban/useCreateLead", () => ({
  useCreateLead: () => ({ mutateAsync: createLead, isPending: false }),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";
import type { Stage } from "@/lib/kanban/types";

const STAGE = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";

const STAGE_THAT_REQUESTS_DOCUMENT = {
  id: STAGE,
  pipeline_id: PIPELINE,
  name: "Contrato assinado",
  is_won: false,
  is_lost: false,
  is_archived: false,
} as unknown as Stage;

function fieldFile() {
  return {
    key: "comprovante",
    label: "Comprovante",
    type: "file",
    obrigatorio_em: { etapas: [STAGE] },
  };
}

function fieldText() {
  return {
    key: "tipo_de_cliente",
    label: "Tipo de cliente",
    type: "text",
    obrigatorio_em: { etapas: [STAGE] },
  };
}

function openLocal(fields: unknown[]) {
  return render(
    <NewLeadDialog
      open
      onOpenChange={() => {}}
      pipelineId={PIPELINE}
      stages={[STAGE_THAT_REQUESTS_DOCUMENT]}
      contactId={CONTACT}
      settings={{ fields }}
    />,
  );
}

async function fillTitle(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Title"), "Contrato do João");
}

beforeEach(() => {
  createLead.mockReset();
  createLead.mockResolvedValue({ data: { id: "lead-1" } });
});

afterEach(cleanup);

describe("New deal in a stage requiring a FILE field (#3433)", () => {
  it("Creates the deal and explains that the attachment is added afterward", async () => {
    const user = userEvent.setup();
    openLocal([fieldFile()]);

    expect(await screen.findByText("Attachments stay on the deal.")).toBeTruthy();

    await fillTitle(user);
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).toMatchObject({ title: "Contrato do João" });
  });

  it("The required-field notice without a way forward no longer appears or blocks the button", async () => {
    const user = userEvent.setup();
    openLocal([fieldFile()]);

    await fillTitle(user);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("CONTROL: an empty required TEXT field still blocks creation", async () => {
    const user = userEvent.setup();
    openLocal([fieldFile(), fieldText()]);

    await fillTitle(user);
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    expect(createLead).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Tipo de cliente");
    expect(screen.getByRole("alert").textContent).not.toContain("Comprovante");
  });
});
