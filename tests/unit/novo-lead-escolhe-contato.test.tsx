import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Contact } from "@/lib/types/contacts";
import type { Stage } from "@/lib/kanban/types";

const criarLead = vi.fn();
vi.mock("@/hooks/kanban/useCreateLead", () => ({
  useCreateLead: () => ({ mutateAsync: criarLead, isPending: false }),
}));

const busca = vi.fn();
vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: (filtros: { search?: string }) => busca(filtros),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";

const ETAPAS = [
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

/** O hook devolve páginas do react-query; o diálogo só lê `data.pages`. */
function paginaCom(contatos: Contact[]) {
  return { data: { pages: [{ data: contatos }] }, isLoading: false };
}

beforeEach(() => {
  criarLead.mockReset();
  criarLead.mockResolvedValue({ data: { id: "lead-1" } });
  busca.mockReset();
  busca.mockReturnValue(paginaCom([MICHELLE]));
});

afterEach(cleanup);

describe("Novo negócio pelo funil — o lead nasce com contato", () => {
  it("escolher um contato da base manda o contact_id na criação", async () => {
    const user = userEvent.setup();
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={ETAPAS}
      />,
    );

    await user.type(await screen.findByLabelText("Contact"), "Michelle");
    await user.click(await screen.findByRole("button", { name: /Michelle/ }));

    await user.type(screen.getByLabelText("Title"), "Consulta trabalhista");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
    expect(criarLead.mock.calls[0]?.[0]).toMatchObject({ contact_id: MICHELLE.id });
  });

  it("fechar o diálogo esquece o contato escolhido — o próximo lead não nasce ligado a ele", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={ETAPAS}
      />,
    );

    await user.type(await screen.findByLabelText("Contact"), "Michelle");
    await user.click(await screen.findByRole("button", { name: /Michelle/ }));

    rerender(
      <NewLeadDialog
        open={false}
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={ETAPAS}
      />,
    );
    rerender(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={ETAPAS}
      />,
    );

    await user.type(await screen.findByLabelText("Title"), "Outro assunto");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
    expect(criarLead.mock.calls[0]?.[0]).not.toHaveProperty("contact_id");
  });

  it("sem contato o lead ainda nasce, mas a tela diz o que ele perde", async () => {
    const user = userEvent.setup();
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={ETAPAS}
      />,
    );

    expect(await screen.findByText(/Without a contact, this deal won't receive WhatsApp messages or enter automations\./i)).toBeTruthy();

    await user.type(screen.getByLabelText("Title"), "Consulta trabalhista");
    await user.click(screen.getByRole("button", { name: "Create deal" }));

    await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
    expect(criarLead.mock.calls[0]?.[0]).not.toHaveProperty("contact_id");
  });

  it("aberto pelo Inbox, que já sabe o contato, o seletor não aparece", async () => {
    const user = userEvent.setup();
    render(
      <NewLeadDialog
        open
        onOpenChange={() => {}}
        pipelineId="33333333-3333-4333-8333-333333333333"
        stages={ETAPAS}
        contactId={MICHELLE.id}
      />,
    );

    await user.type(await screen.findByLabelText("Title"), "Consulta trabalhista");
    expect(screen.queryByLabelText("Contact")).toBeNull();
    // O contato veio na prop; avisar que falta contato seria mentira.
    expect(screen.queryByText(/não recebe WhatsApp/i)).toBeNull();
  });
});
