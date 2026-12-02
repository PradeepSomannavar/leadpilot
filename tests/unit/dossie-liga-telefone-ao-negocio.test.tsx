import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useContactsRelacionados = vi.hoisted(() => vi.fn());
const callByPhone = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({ data: undefined, isLoading: false, isError: true }),
}));
vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: () => ({ data: { pages: [{ data: [] }] }, isLoading: false }),
}));
vi.mock("@/hooks/leads/useContatosRelacionados", () => ({ useContatosRelacionados: useContactsRelacionados }));
vi.mock("@/hooks/leads/useParticipantesDoNegocio", () => ({
  useAdicionarParticipante: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoverParticipante: () => ({ mutate: vi.fn(), isPending: false }),
  useAdicionarPeloTelefone: () => ({ mutateAsync: callByPhone, isPending: false }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/kanban/useBoard", () => ({
  chaveDoQuadro: (pipelineId: string | null) => ["kanban-board", pipelineId],
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ContatoDoNegocio } from "@/components/kanban/ContatoDoNegocio";

function build() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ContatoDoNegocio contactId="c-dono" pipelineId="p-1" leadId="l-1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useContactsRelacionados.mockReturnValue({ data: { data: [] }, isLoading: false, isError: false });
  callByPhone.mockResolvedValue({ contact_id: "c-novo", jaExistia: false });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("dossier — the other customer numbers", () => {
  it("⭐ each person shows the number and shortcut to their conversation", () => {
    useContactsRelacionados.mockReturnValue({
      data: {
        data: [
          {
            contact_id: "c-comprador",
            nome: "Ana",
            papel: "Comprador",
            anonimizado: false,
            telefone: "+5511987654321",
            conversa_id: "conv-ana",
          },

          { contact_id: "c-loja", nome: null, papel: "Store", anonimizado: false, telefone: "+551133224455" },
        ],
      },
      isLoading: false,
      isError: false,
    });
    build();

    const list = screen.getByTestId("pessoas-relacionadas");
    expect(within(list).getByText("+5511987654321")).toBeInTheDocument();
    expect(within(list).getByText("+551133224455")).toBeInTheDocument();
    const links = within(list).getAllByRole("link", { name: /Open conversation with/ });
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/app/inbox?id=conv-ana"]);
    expect(links[0]).toHaveAccessibleName("Open conversation with Ana");
  });

  it("⭐ '+ phone' calls the number entered, with name and role, and closes", async () => {
    build();
    expect(screen.queryByTestId("formulario-do-telefone")).toBeNull();
    fireEvent.click(screen.getByTestId("adicionar-pelo-telefone"));

    const form = screen.getByTestId("formulario-do-telefone");
    fireEvent.change(within(form).getByLabelText("Phone"), { target: { value: " (11) 3322-4455 " } });
    fireEvent.change(within(form).getByLabelText("Name (optional)"), { target: { value: "Loja Centro" } });
    fireEvent.change(within(form).getByLabelText("Role"), { target: { value: "Store" } });
    fireEvent.click(within(form).getByRole("button", { name: "Link to the deal" }));

    await waitFor(() =>
      expect(callByPhone).toHaveBeenCalledWith({
        telefone: "(11) 3322-4455",
        nome: "Loja Centro",
        papel: "Store",
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Phone linked to the deal."));
    await waitFor(() => expect(screen.queryByTestId("formulario-do-telefone")).toBeNull());
  });

  it("contact number that already existed: the message says this", async () => {
    callByPhone.mockResolvedValue({ contact_id: "c-ana", jaExistia: true });
    build();
    fireEvent.click(screen.getByTestId("adicionar-pelo-telefone"));
    const form = screen.getByTestId("formulario-do-telefone");
    fireEvent.change(within(form).getByLabelText("Phone"), { target: { value: "11987654321" } });
    fireEvent.click(within(form).getByRole("button", { name: "Link to the deal" }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "The contact that already had this number was linked to the deal.",
      ),
    );
    expect(callByPhone).toHaveBeenCalledWith({ telefone: "11987654321", nome: null, papel: null });
  });

  it("no number, doesn't call anything and says what's missing", () => {
    build();
    fireEvent.click(screen.getByTestId("adicionar-pelo-telefone"));
    const form = screen.getByTestId("formulario-do-telefone");
    fireEvent.click(within(form).getByRole("button", { name: "Link to the deal" }));

    expect(callByPhone).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Enter the phone.");
  });

  it("API failure keeps the form open, with what was typed", async () => {
    callByPhone.mockRejectedValue(new Error("422"));
    build();
    fireEvent.click(screen.getByTestId("adicionar-pelo-telefone"));
    const form = screen.getByTestId("formulario-do-telefone");
    fireEvent.change(within(form).getByLabelText("Phone"), { target: { value: "123" } });
    fireEvent.click(within(form).getByRole("button", { name: "Link to the deal" }));

    await waitFor(() => expect(callByPhone).toHaveBeenCalled());
    expect(screen.getByTestId("formulario-do-telefone")).toBeInTheDocument();
    expect(within(screen.getByTestId("formulario-do-telefone")).getByLabelText("Phone")).toHaveValue("123");
    expect(toast.success).not.toHaveBeenCalled();
  });
});
