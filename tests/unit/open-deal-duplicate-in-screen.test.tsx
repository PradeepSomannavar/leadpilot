import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Contact } from "@/lib/types/contacts";
import type { Lead } from "@/lib/types/leads";
import type { Stage } from "@/lib/kanban/types";

const createLead = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/kanban/useCreateLead", () => ({
  useCreateLead: () => ({ mutateAsync: createLead, isPending: false }),
}));

const search = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: (filters: { search?: string }) => search(filters),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

const PIPELINE = "33333333-3333-4333-8333-333333333333";
const PIPELINE_OTHER = "44444444-4444-4444-8444-444444444444";

const STAGE_ID = "11111111-1111-4111-8111-111111111111";
const STAGES = [
  {
    id: STAGE_ID,
    name: "New",
    is_won: false,
    is_lost: false,
    is_archived: false,
  },
] as unknown as Stage[];

const MICHELLE = {
  id: "22222222-2222-4222-8222-222222222222",
  display_name: "Michelle",
  name: null,
  phone_number: "5511988887777",
  is_anonymized: false,
  tags: [],
} as unknown as Contact;

const DEAL_OPEN = "55555555-5555-4555-8555-555555555555";


function deal(overwrites: Partial<Lead> = {}): Lead {
  return {
    id: DEAL_OPEN,
    title: "Michelle — contrato antigo",
    organization_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    pipeline_id: PIPELINE,
    stage_id: STAGE_ID,
    contact_id: MICHELLE.id,
    status: "open",
    ...overwrites,
  } as unknown as Lead;
}

function pageWith(contacts: Contact[]) {
  return { data: { pages: [{ data: contacts }] }, isLoading: false };
}


async function fillAndSend(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Contact"), "Michelle");
  await user.click(await screen.findByRole("button", { name: /Michelle/ }));
  await user.type(screen.getByLabelText("Title"), "Segundo negócio");
  await user.click(screen.getByRole("button", { name: "Create deal" }));
}

function renderLocal(leads?: Lead[], contactId?: string) {
  return render(
    <NewLeadDialog
      open
      onOpenChange={() => {}}
      pipelineId={PIPELINE}
      stages={STAGES}
      leads={leads}
      contactId={contactId}
    />,
  );
}

beforeEach(() => {
  createLead.mockReset();
  createLead.mockResolvedValue({ data: { id: "lead-novo" } });
  search.mockReset();
  search.mockReturnValue(pageWith([MICHELLE]));
  toast.success.mockReset();
  toast.error.mockReset();
  toast.warning.mockReset();
});

afterEach(cleanup);

describe("New business — duplicate open business notice, no blocking", () => {
  it("same funnel: shows the notice with a link to the existing one, and only creates it if confirmed", async () => {
    const user = userEvent.setup();
    renderLocal([deal()]);

    await fillAndSend(user);


    expect(createLead).not.toHaveBeenCalled();
    expect(
      await screen.findByText("This contact already has an open deal in this pipeline."),
    ).toBeTruthy();
    expect(screen.getByText("Open one anyway?")).toBeTruthy();



    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(`/app/pipelines/${PIPELINE}?lead=${DEAL_OPEN}`);
    expect(link.textContent).toBe("Michelle — contrato antigo");


    await user.click(screen.getByRole("button", { name: "Create anyway" }));
    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
  });

  it("whoever REFUSES the warning creates nothing — no creation call", async () => {
    const user = userEvent.setup();
    renderLocal([deal()]);

    await fillAndSend(user);
    expect(await screen.findByText("Open one anyway?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Don't create" }));


    await new Promise((r) => setTimeout(r, 50));
    expect(createLead).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("open deal from contact in ANOTHER funnel → without warning, creates directly", async () => {
    const user = userEvent.setup();
    renderLocal([deal({ pipeline_id: PIPELINE_OTHER })]);

    await fillAndSend(user);

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Open one anyway?")).toBeNull();
  });

  it("without a board in hand (Inbox): the warning comes from the meta.avisos API, with the link", async () => {


    createLead.mockResolvedValue({
      data: { id: "lead-novo" },
      meta: {
        avisos: ["negocio_aberto_existente"],
        negocio_aberto_existente: { id: DEAL_OPEN, title: "Michelle — contrato antigo" },
      },
    });
    const user = userEvent.setup();
    renderLocal(undefined, MICHELLE.id);

    await user.type(screen.getByLabelText("Title"), "Segundo negócio");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));

    const [, options] = toast.warning.mock.calls[0] as [string, { description: unknown }];
    const description = options.description as { props: { href: string; children: string } };
    expect(description.props.href).toBe(`/app/pipelines/${PIPELINE}?lead=${DEAL_OPEN}`);
    expect(description.props.children).toBe("Michelle — contrato antigo");
  });
});
