import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { KanbanCardActions } from "@/components/kanban/KanbanCardActions";
import type { Lead } from "@/lib/types/leads";

const estado = vi.hoisted(() => ({ podeMover: true }));
const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const permissao = vi.hoisted(() => vi.fn((_chave: string) => true));

vi.mock("@/lib/api/client", () => ({ apiClient: { post, get, patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (chave: string) => permissao(chave),
}));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useWinLead: () => ({ mutate: vi.fn(), isPending: false }),
  useEditLead: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({ useAssignableAgents: () => ({ data: [] }) }));
vi.mock("@/components/kanban/LoseLeadDialog", () => ({ LoseLeadDialog: () => null }));
vi.mock("@/components/kanban/MoveToOtherPipelineDialog", () => ({
  MoveToOtherPipelineDialog: () => null,
}));
vi.mock("@/components/kanban/EditLeadDialog", () => ({ EditLeadDialog: () => null }));

const LEAD = {
  id: "l-1",
  title: "Proposta da ACME",
  owner_user_id: null,
  owner_agent_id: null,
} as unknown as Lead;

const abrirDossie = vi.hoisted(() => vi.fn());

function renderMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <div className="group" onClick={() => abrirDossie()}>
        <KanbanCardActions lead={LEAD} pipelineId="p-1" />
      </div>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  estado.podeMover = true;
  permissao.mockReset();
  permissao.mockImplementation((chave) => chave === "pipeline.move_card" && estado.podeMover);
  abrirDossie.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: { updated_count: 1 } });
  get.mockReset();
  get.mockResolvedValue({ data: [] });
});

describe("menu do card — Excluir", () => {
  it("excluir pede confirmação nomeando o card e só então apaga pela rota em lote", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));

    expect(await screen.findByText('Delete "Proposta da ACME"?')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    // Qual gate, e não só "algum gate": é `pipeline.move_card` que decide se
    // Excluir aparece, a mesma chave que a rota em lote cobra.
    expect(permissao).toHaveBeenCalledWith("pipeline.move_card");

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith("/api/v1/leads/bulk", {
      action: "delete",
      lead_ids: ["l-1"],
      params: {},
    });
  });

  it("D10: negocio com proposta enviada — a confirmacao avisa antes de excluir", async () => {
    get.mockResolvedValue({ data: [{ status: "enviada", numero: 2, ano: 2026 }] });
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    expect(await screen.findByText(/0002\/2026/)).toBeTruthy();
  });

  it("D10: negocio sem proposta enviada — sem aviso extra na confirmacao", async () => {
    get.mockResolvedValue({ data: [] });
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    expect(screen.queryByText(/stays in Proposals/)).toBeNull();
  });

  it("cancelar fecha a confirmação e segue sem excluir", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByText('Delete "Proposta da ACME"?')).toBeNull());
    expect(post).not.toHaveBeenCalled();
  });

  it("confirmar é o que exclui — e uma vez só, mesmo com dois cliques", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');

    const confirmar = screen.getByRole("button", { name: "Delete" });
    await user.click(confirmar);
    // Segundo clique no MESMO botão: enquanto a rota não responde ele está
    // `disabled`, e excluir em dobro é o erro que não tem desfazer.
    await user.click(confirmar);

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("⭐ clicar FORA da confirmação não abre o dossiê do lead por trás dela", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await screen.findByText('Delete "Proposta da ACME"?');
    abrirDossie.mockReset();

    // O overlay: o irmão do conteúdo dentro do portal, o que cobre a tela.
    const overlay = document.querySelector("[data-slot=alert-dialog-overlay], [role=alertdialog]")!
      .parentElement!.querySelector("div.fixed.inset-0")!;
    await user.click(overlay as HTMLElement);

    expect(abrirDossie).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("CONTROLE: clicar no CARD, fora de qualquer janela, ABRE o dossiê", async () => {
    // Sem este controle, "não abriu o dossiê" passaria também com um card que
    // não abre dossiê nenhum — e a barreira acima estaria medindo o nada.
    const user = userEvent.setup();
    const { container } = renderMenu();
    await user.click(container.querySelector("div.group")!);
    expect(abrirDossie).toHaveBeenCalledTimes(1);
  });

  it("sem permissão de mexer no funil, Excluir não é oferecido", async () => {
    estado.podeMover = false;
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await screen.findByRole("menuitem", { name: "Edit" });
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("sem permissão de mexer no funil, 'Levar para outro funil' também some", async () => {
    estado.podeMover = false;
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    await screen.findByRole("menuitem", { name: "Edit" });
    expect(screen.queryByRole("menuitem", { name: "Move to another pipeline" })).toBeNull();
  });

  it("com permissão, 'Levar para outro funil' aparece no menu — mesmo gate do Excluir", async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole("button", { name: "Deal actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Move to another pipeline" }),
    ).toBeTruthy();
  });

  it("o botão do menu não depende de hover: no toque ele fica visível", () => {
    renderMenu();
    const botao = screen.getByRole("button", { name: "Deal actions" });
    // Mesmo padrão de `components/inbox/MessageBubble.tsx`: visível por padrão,
    // escondido até o hover só onde existe hover.
    expect(botao.className).toContain("[@media(hover:hover)]:opacity-0");
    expect(botao.className).toContain("[@media(hover:hover)]:group-hover:opacity-100");
    expect(botao.className.split(/\s+/)).not.toContain("opacity-0");
    // No desktop quem navega por teclado tabula até aqui: sem isto o foco
    // pousa num botão invisível, que só aparece depois que o menu abre.
    expect(botao.className).toContain("focus-visible:opacity-100");
  });
});
