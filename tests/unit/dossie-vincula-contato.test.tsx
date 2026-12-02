import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useContact = vi.hoisted(() => vi.fn());
const useContactList = vi.hoisted(() => vi.fn());
const useContactsRelacionados = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const showApiError = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));


vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError }));
vi.mock("@/hooks/contacts/useContact", () => ({ useContact }));
vi.mock("@/hooks/contacts/useContactList", () => ({ useContactList }));
type ModuleOfRelacionados = {
  chaveDosContatosRelacionados: (leadId: string | null) => readonly string[];
};
vi.mock("@/hooks/leads/useContatosRelacionados", async () => {
  const real = await vi.importActual<ModuleOfRelacionados>("@/hooks/leads/useContatosRelacionados");
  return { ...real, useContatosRelacionados: useContactsRelacionados };
});
vi.mock("@/hooks/leads/useParticipantesDoNegocio", () => ({
  useAdicionarParticipante: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoverParticipante: () => ({ mutate: vi.fn(), isPending: false }),
  useAdicionarPeloTelefone: () => ({ mutateAsync: vi.fn(), isPending: false }),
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

import { ApiError } from "@/lib/api/types";
import { ContatoDoNegocio } from "@/components/kanban/ContatoDoNegocio";


const PEOPLE: Record<string, unknown> = {
  "c-1": {
    id: "c-1",
    name: "Ana Souza",
    display_name: null,
    email: "ana@exemplo.com",
    phone_number: "+551****8888",
    updated_at: "2026-09-19T10:00:00Z",
    custom_fields: {},
  },
  "c-2": {
    id: "c-2",
    name: "João Souza",
    display_name: null,
    email: null,
    phone_number: "+551****7777",
    updated_at: "2026-09-19T10:00:00Z",
    custom_fields: {},
  },
};


const FIND = {
  id: "c-2",
  name: "João Souza",
  display_name: null,
  phone_number: "+551****7777",
  is_anonymized: false,
};

function build(props: { contactId?: string | null; leadId?: string | null } = {}) {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidar = vi.spyOn(customer, "invalidateQueries");
  const utils = render(
    <QueryClientProvider client={customer}>
      <ContatoDoNegocio
        contactId={props.contactId === undefined ? null : props.contactId}
        pipelineId="p-1"
        leadId={props.leadId === undefined ? "l-1" : props.leadId}
      />
    </QueryClientProvider>,
  );
  return { ...utils, cliente: customer, invalidar };
}

beforeEach(() => {
  vi.clearAllMocks();
  useContact.mockImplementation((id: string) => ({
    data: PEOPLE[id] ? { data: PEOPLE[id] } : undefined,
    isLoading: false,
    isError: false,
  }));
  useContactList.mockReturnValue({ data: { pages: [{ data: [FIND] }] }, isLoading: false });
  useContactsRelacionados.mockReturnValue({ data: { data: [] }, isLoading: false, isError: false });
  api.patch.mockResolvedValue({ data: { id: "l-1", contact_id: "c-2" } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("dossier — link contact to a deal that already exists (#852)", () => {
  it("⭐ contactless: the block offers 'Link contact' instead of just the warning", () => {
    build();


    expect(screen.getByText("This deal has no linked contact.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Link contact" })).toBeInTheDocument();
  });

  it("without the business anchor (card, dossier tests) there is nothing to link", () => {
    build({ leadId: null });

    expect(screen.getByText("This deal has no linked contact.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link contact" })).toBeNull();
  });

  it("⭐ with contact, the block does NOT offer to link — there is already one", () => {
    build({ contactId: "c-1" });

    expect(screen.getByText("Ana Souza")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link contact" })).toBeNull();
  });

  it("⭐ choosing a contact PATCH the lead with the chosen contact_id", async () => {
    const { invalidar } = build();
    fireEvent.click(screen.getByRole("button", { name: "Link contact" }));



    const search = screen.getByLabelText("Search contact");
    fireEvent.change(search, { target: { value: "joão" } });
    await waitFor(() => expect(useContactList).toHaveBeenCalledWith({ search: "joão", limit: 5 }));

    fireEvent.click(screen.getByRole("button", { name: "Link João Souza" }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith("/api/v1/leads/l-1", { contact_id: "c-2" }),
    );

    await waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ["contatos-relacionados", "l-1"] }),
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Contact linked to the deal."),
    );
  });

  it("⭐ after linking, the dossier shows the contact WITHOUT reloading the page", async () => {
    build();
    fireEvent.click(screen.getByRole("button", { name: "Link contact" }));
    fireEvent.click(screen.getByRole("button", { name: "Link João Souza" }));



    await waitFor(() =>
      expect(screen.queryByText("This deal has no linked contact.")).toBeNull(),
    );
    const record = screen.getByTestId("contato-do-negocio");
    expect(within(record).getByText("João Souza")).toBeInTheDocument();
    expect(within(record).getByText("+551****7777")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Link contact" })).toBeNull();
  });

  it("⭐ server failure appears ON THE BLOCK, with the reason he sent", async () => {
    api.patch.mockRejectedValue(
      new ApiError(
        422,
        "validation_error",
        undefined,
        "req-1",
        "O contato é de outra organização.",
      ),
    );
    build();
    fireEvent.click(screen.getByRole("button", { name: "Link contact" }));
    fireEvent.click(screen.getByRole("button", { name: "Link João Souza" }));

    const error = await screen.findByTestId("erro-ao-vincular");
    expect(error).toHaveTextContent("O contato é de outra organização.");


    expect(screen.getByLabelText("Search contact")).toBeInTheDocument();
    expect(screen.queryByText("João Souza", { selector: "dd" })).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("error without server message does not fail silently", async () => {
    api.patch.mockRejectedValue(new Error("boom"));
    build();
    fireEvent.click(screen.getByRole("button", { name: "Link contact" }));
    fireEvent.click(screen.getByRole("button", { name: "Link João Souza" }));

    expect(await screen.findByTestId("erro-ao-vincular")).toHaveTextContent(
      "We couldn't link the contact.",
    );
  });

  it("⭐ unlink a wrong link: PATCH with null contact_id and the block returns to empty", async () => {
    build({ contactId: "c-1" });
    api.patch.mockResolvedValue({ data: { id: "l-1", contact_id: null } });

    fireEvent.click(screen.getByRole("button", { name: "Unlink contact" }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith("/api/v1/leads/l-1", { contact_id: null }),
    );
    await waitFor(() =>
      expect(screen.getByText("This deal has no linked contact.")).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Link contact" })).toBeInTheDocument();
  });

  it("contact that doesn't charge can still be unlinked — that's when it's most needed", async () => {
    useContact.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    build({ contactId: "c-1" });
    api.patch.mockResolvedValue({ data: { id: "l-1", contact_id: null } });

    expect(screen.getByText("Couldn't load the contact.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unlink contact" }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith("/api/v1/leads/l-1", { contact_id: null }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Link contact" })).toBeInTheDocument(),
    );
  });

  it("failure to unlink also appears in the block, with the reason", async () => {
    build({ contactId: "c-1" });
    api.patch.mockRejectedValue(
      new ApiError(409, "conflict", undefined, "req-2", "O contato é o principal da conversa."),
    );

    fireEvent.click(screen.getByRole("button", { name: "Unlink contact" }));

    expect(await screen.findByTestId("erro-ao-vincular")).toHaveTextContent(
      "O contato é o principal da conversa.",
    );
    expect(
      within(screen.getByTestId("contato-do-negocio")).getByText("Ana Souza"),
    ).toBeInTheDocument();
  });
});
