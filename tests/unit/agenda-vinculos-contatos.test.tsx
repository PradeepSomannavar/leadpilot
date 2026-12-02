import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/agenda/vinculos/route";
import { VinculoDaMarcacao } from "@/components/agenda/VinculoDaMarcacao";

const deps = vi.hoisted(() => ({ role: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: deps.from }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/contacts/NewContactDialog", () => ({ NewContactDialog: () => null }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: async (url: string) => (await GET(new Request(`http://localhost${url}`))).json(),
  },
}));

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const contact = {
  id: ID,
  organization_id: "org-a",
  display_name: "Cíntia Nunes",
  name: null,
  phone_number: null,
  is_anonymized: false,
};
type Row = Record<string, unknown>;
let rows: Row[];



function queryLocal(table: string) {
  let date = table === "contacts" ? [...rows] : [];
  let columns: string[] = [];
  const filterName = (column: string, padrao: string) => {
    const term = padrao.replace(/^%|%$/g, "").toLocaleLowerCase();
    return (row: Row) =>
      String(row[column] ?? "")
        .toLocaleLowerCase()
        .includes(term);
  };
  const query = {
    select: vi.fn((cols: string) => {
      columns = cols.split(",");
      return query;
    }),
    eq: vi.fn((col: string, valueLocal: unknown) => {
      date = date.filter((l) => l[col] === valueLocal);
      return query;
    }),
    ilike: vi.fn((col: string, valueLocal: string) => {
      date = date.filter(filterName(col, valueLocal));
      return query;
    }),
    or: vi.fn((filter: string) => {
      const predicados = filter.split(",").map((part) => {
        const [column, operador, ...valueLocal] = part.split(".");
        if (!column || operador !== "ilike") throw new Error("Filtro inesperado");
        return filterName(column, valueLocal.join("."));
      });
      date = date.filter((l) => predicados.some((p) => p(l)));
      return query;
    }),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    then: (resolves: (value: unknown) => unknown) =>
      Promise.resolve({
        data: date.map((l) => Object.fromEntries(columns.map((c) => [c, l[c]]))),
        error: null,
      }).then(resolves),
  };
  return query;
}

beforeEach(() => {
  vi.clearAllMocks();
  rows = [
    contact,
    { ...contact, id: OTHER_ID, organization_id: "org-b" },
    { ...contact, id: "anonimo", is_anonymized: true },
  ];
  deps.role.mockResolvedValue({ ok: true, org: { orgId: "org-a" } });
  deps.from.mockImplementation(queryLocal);
});
async function search(params: Record<string, string> = {}) {
  const answer = await GET(
    new Request(`http://localhost/api/v1/agenda/vinculos?${new URLSearchParams(params)}`),
  );
  expect(answer.status).toBe(200);
  return (await answer.json()).data;
}

describe("Address Book contacts by displayed name", () => {
  it("display_name filled with null name holds exactly the contract { id, name }", async () => {
    expect(await search()).toEqual({
      contacts: [{ id: ID, name: "Cíntia Nunes" }],
      conversations: [],
    });
  });
  it("Cíntia search by the displayed name without exposing another tenant or anonymized contact", async () => {
    expect((await search({ q: "cíntia", organization_id: "org-b" })).contacts).toEqual([
      { id: ID, name: "Cíntia Nunes" },
    ]);
  });
  it("the ID of another tenant does not return contact or consult your conversations", async () => {
    expect(await search({ contact_id: OTHER_ID })).toEqual({ contacts: [], conversations: [] });
    expect(deps.from).not.toHaveBeenCalledWith("conversations");
  });
  it("searching by ID maintains the canonical name and organization filter in conversations", async () => {
    expect((await search({ contact_id: ID })).contacts).toEqual([{ id: ID, name: "Cíntia Nunes" }]);
    expect(deps.from).toHaveBeenCalledWith("conversations");
    const query = deps.from.mock.results[1]?.value;
    expect(query.eq).toHaveBeenCalledWith("organization_id", "org-a");
    expect(query.eq).toHaveBeenCalledWith("contact_id", ID);
  });
  it.each([null, "", "  "])(
    "old registration with display_name %s is still findable by name",
    async (display_name) => {
      rows = [{ ...contact, display_name, name: "Maria Antiga" }];
      expect((await search({ q: "Maria" })).contacts).toEqual([{ id: ID, name: "Maria Antiga" }]);
    },
  );


  it("prefers the registration name (name) when both names are filled in", async () => {
    rows = [{ ...contact, name: "Cíntia Souza Nunes" }];
    expect((await search()).contacts).toEqual([{ id: ID, name: "Cíntia Souza Nunes" }]);
  });
  it("no names uses shared fallback, never an empty option", async () => {
    rows = [{ ...contact, display_name: null }];
    expect((await search()).contacts).toEqual([{ id: ID, name: "No name" }]);
  });
  it("filter delimiters cannot insert conditions into the OR", async () => {
    await search({ q: "Cíntia%,name.ilike._(Nunes)\\" });
    expect(deps.from.mock.results[0]?.value.or).toHaveBeenCalledWith(
      "display_name.ilike.%Cíntia name.ilike. Nunes %,name.ilike.%Cíntia name.ilike. Nunes %",
    );
  });
  it("Who will be served shows Cíntia and the search does not offer to create an existing contact", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <VinculoDaMarcacao contactId="" conversationId="" onChange={onChange} />
      </QueryClientProvider>,
    );
    const wait = { timeout: 5000 };
    const field = screen.getByLabelText("Who will be attended to");
    expect(field).toHaveAttribute("data-contact-id", "");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Cíntia" } });
    expect(await screen.findByRole("option", { name: "Cíntia Nunes" }, wait)).toBeInTheDocument();
    await waitFor(
      () => expect(deps.from.mock.results.some((r) => r.value.or.mock.calls.length > 0)).toBe(true),
      wait,
    );
    expect(screen.queryByRole("button", { name: /Criar/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Cíntia Nunes" }));
    expect(onChange).toHaveBeenLastCalledWith(ID, "");
    qc.clear();
  });
});
