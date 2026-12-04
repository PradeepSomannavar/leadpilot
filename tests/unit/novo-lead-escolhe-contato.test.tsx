import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Contact } from "@/lib/types/contacts";
import type { Stage } from "@/lib/kanban/types";

const createLead = vi.fn();
vi.mock("@/hooks/kanban/useCreateLead", () => ({
  useCreateLead: () => ({ mutateAsync: createLead, isPending: false }),
}));

const search = vi.fn();
vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: (filters: { search?: string }) => search(filters),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

const STAGES = [
  { id: "11111111-1111-4111-8111-111111111111", name: "New", is_won: false, is_lost: false, is_archived: false },
] as unknown as Stage[];

const MICHELLE = {
  id: "22222222-2222-4222-8222-222222222222",
  display_name: "Michelle",
  name: null,
  phone_number: "5511988887777",
  is_anonymized: false,
  tags: [],
} as unknown as Contact;


function pageWith(contacts: Contact[]) {
  return { data: { pages: [{ data: contacts }] }, isLoading: false };
}

beforeEach(() => {
  createLead.mockReset();
  createLead.mockResolvedValue({ data: { id: "lead-1" } });
  search.mockReset();
  search.mockReturnValue(pageWith([MICHELLE]));
});

afterEach(cleanup);

describe("New business through the funnel — the lead is born with contact", () => {
  it("choosing a contact from the base sends the contact_id when creating it", async () => {
    const user = userEvent.setup();
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={STAGES}
      />,
    );

    await user.type(await screen.findByLabelText("Contact"), "Michelle");
    await user.click(await screen.findByRole("button", { name: /Michelle/ }));

    await user.type(screen.getByLabelText("Title"), "Consulta trabalhista");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).toMatchObject({ contact_id: MICHELLE.id });
  });

  it("closing the dialogue forgets the chosen contact — the next lead is not born linked to it", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={STAGES}
      />,
    );

    await user.type(await screen.findByLabelText("Contact"), "Michelle");
    await user.click(await screen.findByRole("button", { name: /Michelle/ }));

    rerender(
      <NewLeadDialog
        open={false}
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={STAGES}
      />,
    );
    rerender(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={STAGES}
      />,
    );

    await user.type(await screen.findByLabelText("Title"), "Outro assunto");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).not.toHaveProperty("contact_id");
  });

  it("without contact the lead is still born, but the screen tells you what it loses", async () => {
    const user = userEvent.setup();
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={STAGES}
      />,
    );

    expect(await screen.findByText(/Without a contact, this deal won't receive WhatsApp messages or enter automations\./i)).toBeTruthy();

    await user.type(screen.getByLabelText("Title"), "Consulta trabalhista");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).not.toHaveProperty("contact_id");
  });

  it("opened by Inbox, which already knows the contact, the selector does not appear", async () => {
    const user = userEvent.setup();
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={STAGES}
        contactId={MICHELLE.id}
      />,
    );

    await user.type(await screen.findByLabelText("Title"), "Consulta trabalhista");
    expect(screen.queryByLabelText("Contact")).toBeNull();

    expect(screen.queryByText(/não recebe WhatsApp/i)).toBeNull();
  });
});
