import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render as renderRTL, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const orgActive = vi.hoisted(() => ({
  atual: null as { currency: string; country: string | null; orgId: string } | null,
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => orgActive.atual,
  useAuth: () => ({ activeOrg: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/inbox/ContactTagsEditor", () => ({ ContactTagsEditor: () => null }));
const edit = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useEditLead: () => ({ mutateAsync: edit.mutateAsync, isPending: false }),
}));

import { LeadFieldsForm } from "@/components/kanban/LeadFieldsForm";

const LEAD_ID = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "33333333-3333-4333-8333-333333333333";

function deal(currencyLocal: string | null, valueCents = 0) {
  return {
    id: LEAD_ID,
    title: "Consultoria",
    description: null,
    value_cents: valueCents,
    currency: currencyLocal,
    stage_id: "22222222-2222-4222-8222-222222222222",
    expected_close_date: null,
    tags: [],
    custom_fields: {},
  } as never;
}

function renderForm(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return renderRTL(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function valueStored(): number {
  const call = edit.mutateAsync.mock.calls[0];
  if (!call) throw new Error("o formulário não chamou a gravação");
  return (call[0] as { patch: { value_cents: number } }).patch.value_cents;
}

beforeEach(() => {
  orgActive.atual = { currency: "USD", country: null, orgId: "org-1" };
  edit.mutateAsync.mockReset();
  edit.mutateAsync.mockResolvedValue({ lead: { id: LEAD_ID } });
});

afterEach(() => {
  cleanup();
  orgActive.atual = null;
  vi.clearAllMocks();
});

describe("Deal value is read in the organization currency (#3331)", () => {
  it("⭐ Dollar: `1,300` saves one thousand three hundred dollars and the echo agrees", async () => {
    const user = userEvent.setup();
    renderForm(<LeadFieldsForm lead={deal("USD")} pipelineId={PIPELINE} />);

    const field = screen.getByLabelText(/^Value \(/);
    await user.clear(field);
    await user.type(field, "1,300");

    expect(await screen.findByText(/= \$1,300\.00/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Save/ }));

    await waitFor(() => expect(edit.mutateAsync).toHaveBeenCalled());
    expect(edit.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: LEAD_ID,
        patch: expect.objectContaining({ value_cents: 130000 }),
      }),
    );
  });

  it("A deal without stored currency uses the organization currency shown by the label", async () => {
    const userLocal = userEvent.setup();
    renderForm(<LeadFieldsForm lead={deal(null)} pipelineId={PIPELINE} />);

    expect(screen.getByText(/Value \(\$\)/)).toBeTruthy();
    const fieldLocal = screen.getByLabelText(/^Value \(/);
    await userLocal.clear(fieldLocal);
    await userLocal.type(fieldLocal, "1,300");
    await userLocal.click(screen.getByRole("button", { name: /Save/ }));

    await waitFor(() => expect(edit.mutateAsync).toHaveBeenCalled());
    expect(valueStored()).toBe(130000);
  });

  it("In reais, nothing changes: `1,300` remains one and thirty because the comma is decimal", async () => {
    orgActive.atual = { currency: "BRL", country: null, orgId: "org-1" };
    const userLocal2 = userEvent.setup();
    renderForm(<LeadFieldsForm lead={deal("BRL")} pipelineId={PIPELINE} />);

    const fieldLocal2 = screen.getByLabelText(/^Value \(/);
    await userLocal2.clear(fieldLocal2);
    await userLocal2.type(fieldLocal2, "1,300");

    expect(await screen.findByText(/= R\$\s?1,30/)).toBeTruthy();

    await userLocal2.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(edit.mutateAsync).toHaveBeenCalled());
    expect(valueStored()).toBe(130);
  });
});
