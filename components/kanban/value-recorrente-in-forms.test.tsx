import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Stage } from "@/lib/kanban/types";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
const edit = vi.hoisted(() => ({ mutateAsync: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null, role: "agent", orgId: "org-1" }),
  useAuth: () => ({ user: { id: "usuario-eu" }, activeOrg: null }),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/inbox/ContactTagsEditor", () => ({ ContactTagsEditor: () => null }));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useEditLead: () => ({ mutateAsync: edit.mutateAsync, isPending: false }),
}));

import { EditLeadDialog } from "@/components/kanban/EditLeadDialog";
import { LeadFieldsForm } from "@/components/kanban/LeadFieldsForm";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

const PIPELINE = "11111111-1111-4111-8111-111111111111";
const STAGELocal = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "44444444-4444-4444-8444-444444444444";

const STAGE: Stage = {
  id: STAGELocal,
  organization_id: "org-1",
  pipeline_id: PIPELINE,
  name: "New",
  slug: "novo",
  position: 0,
  color: null,
  is_won: false,
  is_lost: false,
  is_archived: false,
  expected_duration_hours: null,
};

function deal(recurring: { cents: number | null; meses: number | null }) {
  return {
    id: LEAD_ID,
    organization_id: "org-1",
    pipeline_id: PIPELINE,
    stage_id: STAGELocal,
    title: "Plano clínica",
    description: null,
    value_cents: 300000,
    recurring_value_cents: recurring.cents,
    recurring_period: recurring.cents === null ? null : "monthly",
    recurring_months: recurring.meses,
    currency: "BRL",
    expected_close_date: null,
    tags: [],
    custom_fields: {},
  } as never;
}

function withQuery(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function patchStored(): Record<string, unknown> {
  const call = edit.mutateAsync.mock.calls[0];
  if (!call) throw new Error("o formulário não chamou a gravação");
  return (call[0] as { patch: Record<string, unknown> }).patch;
}

beforeEach(() => {
  edit.mutateAsync.mockReset();
  edit.mutateAsync.mockResolvedValue({ lead: { id: LEAD_ID } });
  Object.values(toastMock).forEach((f) => f.mockReset());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const body = String(url).includes("/api/v1/leads")
        ? { data: { id: LEAD_ID, title: "Plano clínica" } }
        : { data: [] };
      return new Response(JSON.stringify(body), {
        status: String(url).includes("/api/v1/leads") ? 201 : 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("D1 — reopening a new deal without reload does not inherit the previous monthly fee", () => {
  it("Creating with 500/month for 12 months and reopening clears both fields", async () => {
    function Parent() {
      const [openLocal, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            reabrir
          </button>
          <NewLeadDialog open={openLocal} onOpenChange={setOpen} pipelineId={PIPELINE} stages={[STAGE]} leads={[]} />
        </>
      );
    }
    const user = userEvent.setup();
    withQuery(<Parent />);

    await user.type(screen.getByLabelText("Title"), "Plano clínica");
    await user.type(screen.getByLabelText(/^Recurring value \(monthly\)/), "500");
    await user.type(screen.getByLabelText("Duration (months)"), "12");
    await user.click(screen.getByRole("button", { name: "Create deal" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("Deal created"));
    await waitFor(() => expect(screen.queryByLabelText("Title")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "reabrir" }));

    expect(await screen.findByLabelText(/^Recurring value \(monthly\)/)).toHaveValue("");
    expect(screen.getByLabelText("Duration (months)")).toHaveValue("");
  });
});

describe("D2 — deleting the monthly fee also removes duration", () => {
  it.each([
    ["EditLeadDialog (funil)", () => <EditLeadDialog open onOpenChange={() => {}} lead={deal({ cents: 50000, meses: 12 })} pipelineId={PIPELINE} />],
    ["LeadFieldsForm (dossiê)", () => <LeadFieldsForm lead={deal({ cents: 50000, meses: 12 })} pipelineId={PIPELINE} />],
  ])("%s: saves and stores all three as null", async (_name, mount) => {
    const user = userEvent.setup();
    withQuery(mount());

    await user.clear(screen.getByLabelText(/^Recurring value \(monthly\)/));
    await user.click(screen.getByRole("button", { name: /Save/ }));

    await waitFor(() => expect(edit.mutateAsync).toHaveBeenCalled());
    expect(patchStored()).toMatchObject({
      recurring_value_cents: null,
      recurring_period: null,
      recurring_months: null,
    });
    expect(screen.queryByText("Enter the monthly fee to use the duration")).not.toBeInTheDocument();
  });

  it.each([
    ["EditLeadDialog (funil)", () => <EditLeadDialog open onOpenChange={() => {}} lead={deal({ cents: null, meses: null })} pipelineId={PIPELINE} />],
    ["LeadFieldsForm (dossiê)", () => <LeadFieldsForm lead={deal({ cents: null, meses: null })} pipelineId={PIPELINE} />],
  ])("%s: duration for a deal that never had a monthly fee remains rejected", async (_nameLocal, mountLocal) => {
    const user = userEvent.setup();
    withQuery(mountLocal());

    await user.type(screen.getByLabelText("Duration (months)"), "12");
    await user.click(screen.getByRole("button", { name: /Save/ }));

    expect(await screen.findByText("Enter the monthly fee to use the duration")).toBeInTheDocument();
    expect(edit.mutateAsync).not.toHaveBeenCalled();
  });
});
