import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { parDeContatos } from "@/lib/contacts/duplicados";
import { createClient } from "@/lib/supabase/server";

const dismissals = vi.hoisted(() => ({ pares: new Set<string>(), chamadas: 0 }));

/** The current server client: it reads the CPF, not the session. */
const server = vi.hoisted(() => ({ cliente: {} as unknown }));

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ apiActiveOrganization: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => server.cliente }));
vi.mock("@/lib/contacts/dispensar-par", () => ({
  lerParesDispensados: async () => {
    dismissals.chamadas += 1;
    return new Set(dismissals.pares);
  },
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

/** PostgREST's `max_rows = 1000`: the SERVER applies the cap, not `.limit()`. */
const MAX_ROWS = 1000;
const SCAN_LIMIT = 2000;

type Row = Record<string, unknown>;

interface Query {
  tabela: string;
  colunas: string;
  filtros: Array<[string, unknown]>;
  ordens: string[];
  faixas: Array<[number, number]>;
  contou: boolean;
}

function fakeSupabase(
  rowsByTable: Record<string, Row[]>,
  maxRows = MAX_ROWS,
  failure?: { data: null; error: { message: string } },
) {
  const queries: Query[] = [];

  const client = {
    from(table: string) {
      const entry: Query = { tabela: table, colunas: "", filtros: [], ordens: [], faixas: [], contou: false };
      queries.push(entry);

      const filters: Array<(row: Row) => boolean> = [];
      let requestedCount = false;

      const execute = (range: [number, number] | null) => {
        const contactRows = (rowsByTable[table] ?? []).filter((l) => filters.every((f) => f(l)));
        const slice = range ? contactRows.slice(range[0], range[1] + 1) : contactRows;
        return {
          data: slice.slice(0, maxRows),
          count: requestedCount ? contactRows.length : null,
          error: null,
        } as const;
      };

      const builder: Record<string, unknown> = {};
      builder.select = (columns: string, options?: { count?: string }) => {
        entry.colunas = columns;
        requestedCount = options?.count === "exact";
        entry.contou = requestedCount;
        return builder;
      };
      builder.eq = (column: string, value: unknown) => {
        entry.filtros.push([column, value]);
        filters.push((l) => !(column in l) || l[column] === value);
        return builder;
      };
      builder.is = (column: string, value: unknown) => {
        entry.filtros.push([`${column} is`, value]);
        filters.push((l) => (l[column] ?? null) === value);
        return builder;
      };
      builder.order = (column: string) => {
        entry.ordens.push(column);
        return builder;
      };
      builder.in = (column: string, values: unknown[]) => {
        entry.filtros.push([`${column} in`, values]);
        filters.push((l) => values.includes(l[column]));
        return builder;
      };
      builder.not = (column: string, _operator: "is", value: unknown) => {
        entry.filtros.push([`${column} not is`, value]);
        filters.push((l) => (l[column] ?? null) !== value);
        return builder;
      };
      // The server read doesn't paginate: `await` the chain directly.
      builder.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(failure ?? execute(null)).then(resolve);
      // The ORGANIZATION read (#4138) asks for one row; without this, the fake
      // would return a list and the route would read `settings` from an array.
      builder.maybeSingle = () => {
        const response = failure ?? execute(null);
        return Promise.resolve({ ...response, data: (response.data ?? [])[0] ?? null });
      };
      builder.single = () => {
        const response = failure ?? execute(null);
        return Promise.resolve({ ...response, data: (response.data ?? [])[0] ?? null });
      };
      builder.range = (start: number, end: number) => {
        entry.faixas.push([start, end]);
        return Promise.resolve(execute([start, end]));
      };
      // The unpaginated path (and the mutation-check path) is also capped.
      builder.limit = (n: number) => {
        const response = execute(null);
        return Promise.resolve({ ...response, data: (response.data ?? []).slice(0, Math.min(n, maxRows)) });
      };
      return builder;
    },
  };
  return { consultas: queries, client };
}

/** An active contact, with a unique phone by default and increasing `created_at`. */
function contact(i: number, overrides: Row = {}): Row {
  const n = String(i).padStart(4, "0");
  return {
    id: `contato-${n}`,
    name: `Contato ${n}`,
    display_name: null,
    email: null,
    email_normalized: null,
    phone_number: `+553198${String(1000000 + i)}`, // 8 digits starting with 1: no ninth digit
    cpf_hash: null,
    wa_identity: null,
    wa_lid: null,
    is_merged_into: null,
    is_anonymized: false,
    source_metadata: null,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    last_activity_at: null,
    ...overrides,
  };
}

function contactRows(count: number): Row[] {
  return Array.from({ length: count }, (_, k) => contact(k + 1));
}

async function callRoute(): Promise<Response> {
  const { GET } = await import("./route");
  return GET();
}

function body(res: Response): Promise<{ data: unknown; meta: Record<string, unknown> }> {
  return res.json() as never;
}

beforeEach(() => {
  dismissals.pares.clear();
  dismissals.chamadas = 0;
  server.cliente = fakeSupabase({}).client;
  vi.mocked(loadAuthUser).mockResolvedValue({
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as never);
  vi.mocked(apiActiveOrganization).mockResolvedValue({ ok: true, org: { orgId: ORG_ID, name: "Org" } } as never);
});

describe("the duplicate scan reports only what it READ", () => {
  it("⭐ 2,500 contacts: `varreu_tudo: false` (not `true`), and the pair beyond the cap is excluded", async () => {
    const rows = contactRows(2500);
    // Pair INSIDE the scan window (contacts 5 and 1500): one person with ninth-digit
    // variants — the case this screen exists to find.
    rows[4] = contact(5, { phone_number: "+553198966398" });
    rows[1499] = contact(1500, { phone_number: "+5531998966398" });
    // Pair OUTSIDE the window (2100 and 2200): must not appear in the result.
    rows[2099] = contact(2100, { phone_number: "+553191234567" });
    rows[2199] = contact(2200, { phone_number: "+5531991234567" });
    const { consultas: queries, client } = fakeSupabase({ contacts: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callRoute();
    const json = await body(res);

    expect(res.status).toBe(200);
    expect(json.meta.varreu_tudo, "com a base cortada em 1.000, a tela dizia que varreu tudo").toBe(false);
    expect(json.meta.contatos_varridos).toBe(SCAN_LIMIT);

    const groups = json.data as Array<{ contatos: Array<{ id: string }> }>;
    expect(groups, "o par dentro da janela tem de aparecer").toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["contato-0005", "contato-1500"]);

    // The read was PAGINATED in stable order, proving that it didn't regress
    // to a single `.limit`.
    const contacts = queries.filter((c) => c.tabela === "contacts");
    expect(contacts[0]!.ordens).toEqual(["created_at", "id"]);
    expect(contacts.flatMap((c) => c.faixas)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2000],
    ]);
    expect(contacts[0]!.contou, "o fim tem de ser provado pelo count exato").toBe(true);
  });

  it("control: still scans a small database in full and finds the pair", async () => {
    const rows = contactRows(500);
    rows[4] = contact(5, { phone_number: "+553198966398" });
    rows[399] = contact(400, { phone_number: "+5531998966398" });
    const { client } = fakeSupabase({ contacts: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const json = await body(await callRoute());

    expect(json.meta.varreu_tudo).toBe(true);
    expect(json.meta.contatos_varridos).toBe(500);
    const groups = json.data as Array<{ contatos: Array<{ id: string }> }>;
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["contato-0005", "contato-0400"]);
  });

  it("boundary: exactly 2,000 contacts still yields `varreu_tudo: true`", async () => {
    const { client } = fakeSupabase({ contacts: contactRows(2000) });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const json = await body(await callRoute());

    expect(json.meta.varreu_tudo).toBe(true);
    expect(json.meta.contatos_varridos).toBe(2000);
  });

  it("does not stop at a short page when `max_rows` is SMALLER than the page size", async () => {
    const rows = contactRows(2500);
    rows[4] = contact(5, { phone_number: "+553198966398" });
    rows[1499] = contact(1500, { phone_number: "+5531998966398" });
    const { client } = fakeSupabase({ contacts: rows }, 300);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const json = await body(await callRoute());

    expect(json.meta.varreu_tudo).toBe(false);
    expect(json.meta.contatos_varridos).toBe(SCAN_LIMIT);
    const groups = json.data as Array<{ contatos: Array<{ id: string }> }>;
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["contato-0005", "contato-1500"]);
  });
});

describe("name matches: suggestions follow strong matches and respect dismissals", () => {
  /** A strong group (same phone, with and without the ninth digit) and a name-only pair. */
  function scenario(): Row[] {
    const rows = contactRows(60);
    rows[4] = contact(5, { phone_number: "+553198966398" });
    rows[5] = contact(6, { phone_number: "+5531998966398" });
    rows[9] = contact(10, { name: "Clínica Santos Odontologia", phone_number: "+553191110010" });
    rows[19] = contact(20, {
      name: "Santos Odontologia Clínica Avançada",
      phone_number: "+553****0020",
    });
    return rows;
  }

  /** The organization from the SERVER client, with the #4138 option set as requested. */
  function withOption(enabled: boolean, contacts: Row[] = scenario()) {
    const { client } = fakeSupabase({
      contacts,
      organizations: [{ id: ORG_ID, settings: { crm: { duplicados_por_nome: enabled } } }],
    });
    server.cliente = client;
    vi.mocked(createClient).mockResolvedValue(client as never);
  }

  it("⭐ when the option is OFF (the default), skips name matches and doesn't read dismissals", async () => {
    withOption(false);

    const json = await body(await callRoute());
    const groups = json.data as Array<{ motivos: string[] }>;

    expect(groups.map((g) => g.motivos)).toEqual([["telefone"]]);
    expect(json.meta.sugestao_por_nome, "a tela precisa saber que a seção está desligada").toBe(false);
    expect(dismissals.chamadas, "desligada, a dispensa não tem o que esconder").toBe(0);
  });

  it("returns the name pair with the nome_parecido reason AFTER the strong group", async () => {
    // Mutation check: putting similar names BEFORE strong matches breaks the order assertion.
    withOption(true);

    const groups = (await body(await callRoute())).data as Array<{
      motivos: string[];
      contatos: Array<{ id: string; address_book_name: unknown }>;
    }>;

    expect(groups.map((g) => g.motivos)).toEqual([["telefone"], ["nome_parecido"]]);
    expect(groups[1]!.contatos.map((c) => c.id)).toEqual(["contato-0010", "contato-0020"]);
    // The new field reaches the UI, even when null.
    expect(groups[1]!.contatos[0]!.address_book_name).toBeNull();
    expect(dismissals.chamadas, "ligada, a dispensa é lida").toBe(1);
  });

  it("hides a dismissed pair even in reverse order and regardless of the viewer's role", async () => {
    // Mutation check: ignoring `lerParesDispensados` leaves the name pair in the list.
    dismissals.pares.add(parDeContatos("contato-0020", "contato-0010"));
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: USER_ID,
      email: "a@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "pt-BR",
      organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "viewer" }],
    } as never);
    withOption(true);

    const groups = (await body(await callRoute())).data as Array<{ motivos: string[] }>;

    expect(groups.map((g) => g.motivos)).toEqual([["telefone"]]);
  });

});

describe("CPF in duplicate scans", () => {
  const CPF_A = "1111111111111111111111111111111111111111111111111111111111111111";

  function withCpf(rows: Row[]): Row[] {
    // Two contacts with the SAME CPF but different names and phone numbers —
    // the real case the screen failed to find.
    rows[4] = contact(5, { name: "Maria Souza Lima", cpf_hash: CPF_A });
    rows[149] = contact(150, { name: "M. S. Lima", cpf_hash: CPF_A });
    return rows;
  }

  /** The session reads the database; the server can see its CPF data. */
  function setup(sessionRows: Row[] = contactRows(300)) {
    const session = fakeSupabase({ contacts: sessionRows });
    const serverRead = fakeSupabase({ contacts: withCpf(contactRows(300)) });
    vi.mocked(createClient).mockResolvedValue(session.client as never);
    server.cliente = serverRead.client;
    return { sessao: session, doServidor: serverRead };
  }

  it("⭐ groups matching CPFs with reason `cpf`, and reads CPF on the server", async () => {
    const { sessao: session, doServidor: serverRead } = setup();

    const json = await body(await callRoute());
    const groups = json.data as Array<{ motivos: string[]; contatos: Array<{ id: string }> }>;

    expect(groups).toHaveLength(1);
    expect(groups[0]!.motivos).toEqual(["cpf"]);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["contato-0005", "contato-0150"]);

    // Mutation check: adding `cpf_hash` back to `CONTACT_COLUMNS` fails the first
    // assertion; removing the server read leaves the group above empty.
    for (const read of session.consultas) expect(read.colunas).not.toContain("cpf_hash");
    expect(serverRead.consultas.some((c) => c.colunas.includes("cpf_hash"))).toBe(true);
  });

  it("reads only records visible to the session and in the session's organization", async () => {
    // The session can't see record 150, so it cannot be used to form a pair.
    const { doServidor: serverRead } = setup(contactRows(100));

    const json = await body(await callRoute());
    expect(json.data).toEqual([]);

    const requests = serverRead.consultas.filter((c) => c.tabela === "contacts");
    expect(requests.length).toBe(1);
    // Mutation check: removing `.eq("organization_id", …)` fails this assertion.
    expect(requests[0]!.filtros).toContainEqual(["organization_id", ORG_ID]);
    const ids = requests[0]!.filtros.find(([c]) => c === "id in")![1] as string[];
    expect(ids).toHaveLength(100);
    expect(ids).not.toContain("contato-0150");
  });

  it("makes multiple requests for more than one batch of IDs without losing the pair", async () => {
    // Records 5 and 150 fall into different batches (each batch holds 100).
    const { doServidor: serverRead } = setup();

    const json = await body(await callRoute());
    expect((json.data as unknown[]).length).toBe(1);
    expect(serverRead.consultas.filter((c) => c.tabela === "contacts").length).toBe(3);
  });

  it("returns a route error on a CPF read failure, not a list without the pair", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ contacts: contactRows(10) }).client as never);
    server.cliente = fakeSupabase({}, MAX_ROWS, { data: null, error: { message: "fora" } }).client;

    const res = await callRoute();
    expect(res.status).toBe(500);
  });

  it("does NOT expose `cpf_hash` in JSON, even in the group details", async () => {
    setup();

    const res = await callRoute();
    const text = await res.clone().text();

    expect(text).not.toContain("cpf_hash");
    expect(text).not.toContain(CPF_A);
    // Positive control: the group is present (an empty payload wouldn't contain the hash either).
    const json = (await res.json()) as { data: unknown[] };
    expect(json.data).toHaveLength(1);
  });

  it("keeps `eq(organization_id)` on the read so other organizations are excluded", async () => {
    // Mutation check: removing `.eq("organization_id", …)` fails this assertion.
    const { sessao: session } = setup();

    await callRoute();

    const read = session.consultas.find((c) => c.tabela === "contacts")!;
    expect(read.filtros).toContainEqual(["organization_id", ORG_ID]);
  });
});

describe("WhatsApp in duplicate scans", () => {
  const LID = "100000000000001";

  function withLid(rows: Row[]): Row[] {
    rows[4] = contact(5, {
      name: "Maria Souza",
      wa_identity: `lid:${LID}`,
      wa_lid: LID,
    });
    rows[149] = contact(150, {
      name: "M. Souza Atendimento",
      wa_identity: `lid:${LID}`,
      wa_lid: LID,
    });
    return rows;
  }

  it("⭐ groups matching WhatsApp accounts with reason `whatsapp` and queries BOTH columns", async () => {
    const { consultas: queries, client } = fakeSupabase({ contacts: withLid(contactRows(300)) });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const json = await body(await callRoute());
    const groups = json.data as Array<{ motivos: string[]; contatos: Array<{ id: string }> }>;

    expect(groups).toHaveLength(1);
    expect(groups[0]!.motivos).toEqual(["whatsapp"]);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["contato-0005", "contato-0150"]);

    // Mutation check: removing `wa_identity`/`wa_lid` from `CONTACT_COLUMNS` fails
    // this assertion — and the database pair would no longer be found.
    const read = queries.find((c) => c.tabela === "contacts")!;
    expect(read.colunas).toContain("wa_identity");
    expect(read.colunas).toContain("wa_lid");
  });

  it("does NOT expose `wa_identity` or `wa_lid` in JSON", async () => {
    const { client } = fakeSupabase({ contacts: withLid(contactRows(300)) });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callRoute();
    const text = await res.clone().text();

    expect(text).not.toContain("wa_identity");
    expect(text).not.toContain("wa_lid");
    expect(text).not.toContain(LID);
    // Positive control: the group is present (an empty payload wouldn't contain the lid either).
    const json = (await res.json()) as { data: unknown[] };
    expect(json.data).toHaveLength(1);
  });
});
