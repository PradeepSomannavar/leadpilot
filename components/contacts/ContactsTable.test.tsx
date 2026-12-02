import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContactsTable } from "./ContactsTable";
import type { Contact } from "@/lib/types/contacts";
import { contrasteNoTema, tokenDaClasse } from "@/tests/setup/contraste-do-utilitario";


vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ country: "BR", cliente_pela_agenda: false }),
}));
vi.mock("@/components/channels/SeletorDeCanalParaConversa", () => ({
  useConversaNovaComEscolhaDeCanal: () => ({
    iniciarConversa: vi.fn(),
    abrindo: false,
    seletor: null,
  }),
}));
vi.mock("@/hooks/contacts/useDeleteContact", () => ({
  useDeleteContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
  mensagemDeBloqueioPorVinculo: vi.fn(() => "mensagem de bloqueio"),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ vinculos: 0, agendamentos: 0 }),
    patch: vi.fn().mockResolvedValue({}),
    post: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
}));

const contact: Contact = {
  id: "00000000-0000-4000-8000-000000000001",
  organization_id: "00000000-0000-4000-8000-000000000002",
  name: "Web Speed",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: "+5519936197571",
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  blocked_reason: null,
  is_personal: false,
  ai_opt_out: false,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: ["cliente"],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-10-01T12:00:00.000Z",
  updated_at: "2026-10-01T12:00:00.000Z",
  last_activity_at: "2026-10-10T19:00:00.000Z",
  first_service_at: null,
};

function renderTable(
  contacts: Contact[] = [contact],
  selection?: {
    selecionados?: Set<string>;
    onAlternarSelecao?: (id: string) => void;
    onSelecionarTodosVisiveis?: () => void;
  },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ContactsTable
        contacts={contacts}
        orderBy="display_name"
        orderDir="asc"
        onSort={() => {}}
        {...selection}
      />
    </QueryClientProvider>,
  );
}

function rowOfContact() {
  const nameLocal = screen.getByText("Web Speed");
  return nameLocal.closest("tr") as HTMLElement;
}

describe("ContactsTable — row editing shortcut (issue #2715)", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("Shows the pencil between conversation and deletion actions, naming the contact", () => {
    renderTable();
    const buttons = within(rowOfContact()).getAllByRole("button");
    const labels = buttons.map((b) => b.getAttribute("aria-label"));
    expect(labels).toHaveLength(3);
    expect(labels[0]).toMatch(/Conversation/i);
    expect(labels[1]).toBe("Edit contact Web Speed");
    expect(labels[2]).toBe("Delete contact Web Speed");
  });

  it("Opens EditContactDialog prefilled from the row", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(screen.getByRole("button", { name: "Edit contact Web Speed" }));
    expect(await screen.findByText("Edit contact")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Web Speed")).toBeInTheDocument();
  });

  it("Closing clears state and the pencil reopens it again", async () => {
    const user = userEvent.setup();
    renderTable();
    const buttonEdit = () => screen.getByRole("button", { name: "Edit contact Web Speed" });
    await user.click(buttonEdit());
    await screen.findByText("Edit contact");
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByText("Edit contact")).not.toBeInTheDocument(),
    );
    await user.click(buttonEdit());
    expect(await screen.findByText("Edit contact")).toBeInTheDocument();
  });

  it("An anonymized contact gets no pencil, as in its record; an ordinary row still has one", () => {
    const anonymized: Contact = {
      ...contact,
      id: "00000000-0000-4000-8000-000000000003",
      name: "Cliente Anonimizado #7",
      phone_number: null,
      is_anonymized: true,
      anonymized_at: "2026-10-02T12:00:00.000Z",
    };
    renderTable([contact, anonymized]);
    const rowAnon = screen.getByText("Cliente Anonimizado #7").closest("tr") as HTMLElement;
    expect(within(rowAnon).queryByRole("button", { name: /Edit contact/ })).toBeNull();
    expect(
      within(rowOfContact()).getByRole("button", { name: "Edit contact Web Speed" }),
    ).toBeInTheDocument();
  });
});

describe("ContactsTable — multiple selection (#2484, F3)", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  const otherContact: Contact = {
    ...contact,
    id: "00000000-0000-4000-8000-000000000009",
    name: "Outro Contato",
    tags: [],
  };

  it("Without selection props, no checkboxes appear", () => {
    renderTable([contact, otherContact]);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("With selection props, each row gets a checkbox and clicking toggles the correct contact", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    renderTable([contact, otherContact], {
      selecionados: new Set([contact.id]),
      onAlternarSelecao: onToggle,
      onSelecionarTodosVisiveis: vi.fn(),
    });

    const boxOfWebSpeed = screen.getByTestId(`selecionar-contato-${contact.id}`);
    const boxOfOther = screen.getByTestId(`selecionar-contato-${otherContact.id}`);
    expect(boxOfWebSpeed).toHaveAttribute("aria-checked", "true");
    expect(boxOfOther).toHaveAttribute("aria-checked", "false");

    await user.click(boxOfOther);
    expect(onToggle).toHaveBeenCalledWith(otherContact.id);
  });

  it("The header selects all visible contacts at once", async () => {
    const user = userEvent.setup();
    const onSelectAll = vi.fn();
    renderTable([contact, otherContact], {
      selecionados: new Set(),
      onAlternarSelecao: vi.fn(),
      onSelecionarTodosVisiveis: onSelectAll,
    });

    await user.click(screen.getByTestId("selecionar-todos-contatos"));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it("The row checkbox names the contact for screen reader users", () => {
    renderTable([contact], {
      selecionados: new Set(),
      onAlternarSelecao: vi.fn(),
      onSelecionarTodosVisiveis: vi.fn(),
    });
    expect(screen.getByRole("checkbox", { name: "Select contact Web Speed" })).toBeInTheDocument();
  });

  it("The UNCHECKED checkbox border exceeds 3:1 against the row in both themes (WCAG 1.4.11)", () => {
    renderTable([contact], {
      selecionados: new Set(),
      onAlternarSelecao: vi.fn(),
      onSelecionarTodosVisiveis: vi.fn(),
    });
    for (const box of [
      screen.getByTestId(`selecionar-contato-${contact.id}`),
      screen.getByTestId("selecionar-todos-contatos"),
    ]) {
      const border = tokenDaClasse(box.className, "border");
      for (const theme of ["claro", "escuro"] as const) {
        expect(contrasteNoTema(border, "surface", theme), `${border} no ${theme}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
