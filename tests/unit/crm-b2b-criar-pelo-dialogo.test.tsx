import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { BuscarEEscolher, type Opcao } from "@/components/crm-b2b/BuscarEEscolher";
import { telefoneOuEmail } from "@/components/crm-b2b/telefone-ou-email";

afterEach(cleanup);

let rows: Array<Record<string, unknown>> = [];
beforeEach(() => {
  rows = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ data: rows }), { status: 200 })),
  );
});

const map = (l: Record<string, unknown>): Opcao => ({
  id: l.id as string,
  titulo: l.full_name as string,
});

function build(extra: Partial<Parameters<typeof BuscarEEscolher>[0]> = {}) {
  const onConfirm = vi.fn(async () => null);
  const action = vi.fn(async () => null);
  const onOpenChange = vi.fn();
  render(
    <BuscarEEscolher
      aberto
      onAbertoChange={onOpenChange}
      titulo="Add person"
      endpoint="/api/v1/people"
      mapear={map}
      placeholder="Buscar pessoa"
      rotuloConfirmar="Add"
      onConfirmar={onConfirm}
      criarNovo={{ rotulo: "Create new person", acao: action }}
      {...extra}
    />,
  );
  return { onConfirmar: onConfirm, acao: action, onAbertoChange: onOpenChange };
}

describe("SearchAndChoose — the main button creates someone who doesn’t exist", () => {
  it("⭐ new name: the footer turns 'Create new person: <name>', on, and creates", async () => {
    const { acao: action, onConfirmar: onConfirm, onAbertoChange: onOpenChange } = build();
    fireEvent.change(screen.getByPlaceholderText("Buscar pessoa"), {
      target: { value: "William" },
    });

    const button = await screen.findByRole("button", { name: "Create new person: William" });
    await waitFor(() => expect(button).toBeEnabled());

    expect(screen.getAllByRole("button", { name: /Create new person/ })).toHaveLength(1);

    fireEvent.click(button);
    await waitFor(() => expect(action).toHaveBeenCalledWith("William"));
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("choosing someone from the list, the footer returns to 'Add' and turns on — it doesn't create", async () => {
    rows = [{ id: "p-1", full_name: "William Souza" }];
    const { acao: action, onConfirmar: onConfirm } = build();
    fireEvent.change(screen.getByPlaceholderText("Buscar pessoa"), {
      target: { value: "William" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "William Souza" }));

    const add = screen.getByRole("button", { name: "Add" });
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith({ id: "p-1", titulo: "William Souza" }),
    );
    expect(action).not.toHaveBeenCalled();
  });

  it("empty search: nothing to create, 'Add' off", async () => {
    build();
    await waitFor(() => expect(screen.getByRole("button", { name: "Add" })).toBeDisabled());
  });

  it("without `criarNovo` (only on), typing does not turn on the button", async () => {
    build({ criarNovo: undefined });
    fireEvent.change(screen.getByPlaceholderText("Buscar pessoa"), {
      target: { value: "No one" },
    });
    await screen.findByText("Nothing found.");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("`aceita` refuses the text: does not offer to create (name released does not become contact)", async () => {
    const action = vi.fn(async () => null);
    build({
      rotuloConfirmar: "Link",
      criarNovo: {
        rotulo: "Create contact",
        acao: action,
        aceita: (text) => telefoneOuEmail(text) !== null,
      },
    });
    const field = screen.getByPlaceholderText("Buscar pessoa");

    fireEvent.change(field, { target: { value: "William" } });
    await screen.findByText("Nothing found.");
    expect(screen.getByRole("button", { name: "Link" })).toBeDisabled();

    fireEvent.change(field, { target: { value: "(16) 99999-0001" } });
    const create = await screen.findByRole("button", { name: "Create contact: (16) 99999-0001" });
    await waitFor(() => expect(create).toBeEnabled());
  });

  it("`buscaInicial` already appears in the field when opening (the name of the WhatsApp contact)", async () => {
    build({ buscaInicial: "Ana" });
    expect(screen.getByPlaceholderText("Buscar pessoa")).toHaveValue("Ana");
    expect(await screen.findByRole("button", { name: "Create new person: Ana" })).toBeEnabled();
  });
});

describe("phoneOrEmail — which becomes a new contact", () => {
  it("Brazilian telephone with area code becomes E.164", () => {
    expect(telefoneOuEmail("(16) 99999-0001")).toEqual({ phone_number: "+5516999990001" });
    expect(telefoneOuEmail("+55 16 99999-0001")).toEqual({ phone_number: "+5516999990001" });
  });
  it("email becomes email, in lower case", () => {
    expect(telefoneOuEmail(" Ana@Empresa.com.br ")).toEqual({ email: "ana@empresa.com.br" });
  });
  it("name, short or empty number: null", () => {
    expect(telefoneOuEmail("William")).toBeNull();
    expect(telefoneOuEmail("1234")).toBeNull();
    expect(telefoneOuEmail("  ")).toBeNull();
  });
});

describe("NovoContato — phone and email in the SAME contact", () => {
  it("⭐ records just one contact, with both of you, and calls the person", async () => {
    const { NovoContato: NewContact } = await import("@/components/crm-b2b/NovoContato");
    const calls: Array<{ url: string; corpo: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, corpo: init?.body ? JSON.parse(init.body as string) : null });
        if (url === "/api/v1/contacts") {
          return new Response(JSON.stringify({ data: { contact: { id: "c-9" } } }), { status: 201 });
        }
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      }),
    );
    const onClose = vi.fn();
    render(
      <NewContact
        inicial={{ telefone: "(16) 99999-0001", email: "" }}
        personId="p-1"
        nome="William"
        onFechar={onClose}
        onCriado={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Phone")).toHaveValue("(16) 99999-0001");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "William@Empresa.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Create contact" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toEqual([
      {
        url: "/api/v1/contacts",
        corpo: {
          name: "William",
          phone_number: "+5516999990001",
          email: "william@empresa.com",
          source: "manual",
        },
      },
      { url: "/api/v1/contacts/c-9/person", corpo: { person_id: "p-1" } },
    ]);
  });

  it("invalid phone doesn't record anything and says why", async () => {
    const { NovoContato: NewContact } = await import("@/components/crm-b2b/NovoContato");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(
      <NewContact
        inicial={{ telefone: "1234", email: "" }}
        personId="p-1"
        nome="William"
        onFechar={vi.fn()}
        onCriado={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create contact" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid phone: use area code and number.");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("AddEmailToContato — the email from the form goes to the contact on the phone", () => {
  async function buildJoin(candidates: Array<{ id: string; rotulo: string }>) {
    const { JuntarEmailAoContato: JoinEmailToContact } = await import("@/components/crm-b2b/JuntarEmailAoContato");
    const f = vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const onDone = vi.fn();
    const onCreateContact = vi.fn();
    render(
      <JoinEmailToContact
        email="wilson@empresa.com"
        candidatos={candidates}
        onFeito={onDone}
        onCriarContato={onCreateContact}
        onErro={vi.fn()}
      />,
    );
    return { f, onFeito: onDone, onCriarContato: onCreateContact };
  }

  it("⭐ a phone without email: add it directly (PATCH with the email)", async () => {
    const { f, onFeito: onDone } = await buildJoin([{ id: "c-1", rotulo: "(11) 99877-6543" }]);
    fireEvent.click(screen.getByRole("button", { name: "Merge into contact" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(f).toHaveBeenCalledWith(
      "/api/v1/contacts/c-1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ email: "wilson@empresa.com" }) }),
    );
  });

  it("more than one: asks which one, and only records the chosen one", async () => {
    const { f } = await buildJoin([
      { id: "c-1", rotulo: "(11) 1111-1111" },
      { id: "c-2", rotulo: "(11) 2222-2222" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Merge into contact" }));
    expect(f).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "(11) 2222-2222" }));
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    expect(f).toHaveBeenCalledWith("/api/v1/contacts/c-2", expect.anything());
  });

  it("no phone without email: offers to create the contact, without recording anything", async () => {
    const { f, onCriarContato: onCreateContact } = await buildJoin([]);
    fireEvent.click(screen.getByRole("button", { name: "Create contact" }));
    expect(onCreateContact).toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });
});
