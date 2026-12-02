import { describe, expect, it } from "vitest";

import {
  contatosDonosDosExtras,
  encontrarContatoPorTelefone,
  encontrarContatoPorTelefoneComBloqueio,
  encontrarContatoPorTelefoneComNome,
  idsDoContatoEGemeos,
} from "@/lib/channels/contato-por-telefone";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "aaaaaaaa-0000-4000-8000-000000000002";

const WITHOUT_NONO = "+553284793302";
const WITH_NONO = "+5532984793302";
const NUMBER_DO_MAIN = "+5531991112222";

interface Row {
  [column: string]: unknown;
}
interface Database {
  contacts: Row[];
  contact_phones: Row[];
}
interface Filter {
  tabela: string;
  op: "eq" | "in" | "is" | "not";
  coluna: string;
  valor: unknown;
}

function fakeAdmin(database: Database, filters: Filter[] = []) {
  return {
    from(table: string) {
      const rows = database[table as keyof Database] ?? [];
      let result: Row[] = rows;
      let limit: number | null = null;

      let columnsRequests: string[] | null = null;
      const projeta = (rs: Row[]): Row[] =>
        columnsRequests
          ? rs.map((r) => Object.fromEntries(columnsRequests!.map((k) => [k, r[k]])))
          : rs;
      const b = {
        select(columns?: string) {
          if (columns) columnsRequests = columns.split(",").map((s) => s.trim());
          return b;
        },
        eq(column: string, value: unknown) {
          filters.push({ tabela: table, op: "eq", coluna: column, valor: value });
          result = result.filter((r) => r[column] === value);
          return b;
        },
        in(column: string, values: unknown[]) {
          filters.push({ tabela: table, op: "in", coluna: column, valor: values });
          result = result.filter((r) => values.includes(r[column]));
          return b;
        },
        is(column: string, value: null) {
          filters.push({ tabela: table, op: "is", coluna: column, valor: value });
          result = result.filter((r) => (r[column] ?? null) === value);
          return b;
        },
        limit(n: number) {
          limit = n;
          return b;
        },
        maybeSingle() {
          const first = projeta(limit !== null ? result.slice(0, limit) : result)[0] ?? null;
          return Promise.resolve({ data: first, error: null });
        },
        then(onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
          const cut = projeta(limit !== null ? result.slice(0, limit) : result);
          return Promise.resolve({ data: cut, error: null }).then(onF, onR);
        },
      };
      return b;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}


function databaseWithOneExtra(extra: { numero: string; org?: string; dona?: string } | null): Database {
  const database: Database = {
    contacts: [
      {
        id: "dona",
        organization_id: ORG,
        phone_number: NUMBER_DO_MAIN,
        name: "Clínica Aurora",
        is_blocked: false,
        is_personal: false,
        is_merged_into: null,
      },
    ],
    contact_phones: [],
  };
  if (extra) {
    database.contact_phones.push({
      organization_id: extra.org ?? ORG,
      contact_id: extra.dona ?? "dona",
      phone_number: extra.numero,
    });
  }
  return database;
}

describe("no extra: the result is today", () => {
  it("main finding due to the spelling without the ninth remains the same and without the extra mark", async () => {
    const database = databaseWithOneExtra(null);
    database.contacts[0]!.phone_number = WITH_NONO;

    const find = await encontrarContatoPorTelefone(fakeAdmin(database), ORG, WITHOUT_NONO);

    expect(find).toEqual({ id: "dona", phone_number: WITH_NONO });
    expect(find).not.toHaveProperty("achado_pelo_extra");
  });

  it("number that doesn't exist anywhere remains null", async () => {
    const find = await encontrarContatoPorTelefone(fakeAdmin(databaseWithOneExtra(null)), ORG, "+14155550123");
    expect(find).toBeNull();
  });
});

describe("without main, the extra finds the DONA chip", () => {
  it("returns the owner and the number that arrived, marked as found by the extra", async () => {
    const database = databaseWithOneExtra({ numero: WITH_NONO });

    const find = await encontrarContatoPorTelefone(fakeAdmin(database), ORG, WITHOUT_NONO);

    expect(find).toEqual({ id: "dona", phone_number: WITH_NONO, achado_pelo_extra: true });
  });

  it("the main one wins over the extra one: if both exist, the main one is the one that counts", async () => {


    const database: Database = {
      contacts: [
        { id: "principal", organization_id: ORG, phone_number: WITH_NONO, is_merged_into: null },
        { id: "outra", organization_id: ORG, phone_number: NUMBER_DO_MAIN, is_merged_into: null },
      ],
      contact_phones: [{ organization_id: ORG, contact_id: "outra", phone_number: WITH_NONO }],
    };

    const find = await encontrarContatoPorTelefone(fakeAdmin(database), ORG, WITH_NONO);

    expect(find?.id).toBe("principal");
    expect(find).not.toHaveProperty("achado_pelo_extra");
  });

  it("the version with name and lock can also be found by the owner, with her columns", async () => {
    const database = databaseWithOneExtra({ numero: WITH_NONO });
    database.contacts[0]!.is_blocked = true;

    const withName = await encontrarContatoPorTelefoneComNome(fakeAdmin(database), ORG, WITHOUT_NONO);
    const withLock = await encontrarContatoPorTelefoneComBloqueio(fakeAdmin(database), ORG, WITHOUT_NONO);

    expect(withName).toMatchObject({ id: "dona", name: "Clínica Aurora", achado_pelo_extra: true });
    expect(withLock).toMatchObject({ id: "dona", is_blocked: true, is_personal: false });
  });
});

describe("extra fused token does not count", () => {
  it("the owner is on the fusion tombstone: no token is found", async () => {
    const database = databaseWithOneExtra({ numero: WITH_NONO });
    database.contacts[0]!.is_merged_into = "vencedora";

    const find = await encontrarContatoPorTelefone(fakeAdmin(database), ORG, WITHOUT_NONO);

    expect(find).toBeNull();
  });
});

describe("consultation of extras is the responsibility of the organization", () => {
  it("the add-on from ANOTHER organization does not find the record, and the query takes organization_id", async () => {
    const database = databaseWithOneExtra({ numero: WITH_NONO, org: ORG_B });
    const filters: Filter[] = [];

    const find = await encontrarContatoPorTelefone(fakeAdmin(database, filters), ORG, WITHOUT_NONO);

    expect(find).toBeNull();
    const queryToExtras = filters.filter((f) => f.tabela === "contact_phones");
    expect(queryToExtras.length).toBeGreaterThan(0);
    expect(queryToExtras).toContainEqual(
      expect.objectContaining({ op: "eq", coluna: "organization_id", valor: ORG }),
    );
  });

  it("The owner's reading also filters by organization", async () => {
    const database = databaseWithOneExtra({ numero: WITH_NONO });
    const filters: Filter[] = [];

    await encontrarContatoPorTelefone(fakeAdmin(database, filters), ORG, WITHOUT_NONO);

    const readingOfOwner = filters.filter((f) => f.tabela === "contacts" && f.coluna === "id");
    expect(readingOfOwner.length).toBeGreaterThan(0);
    expect(filters).toContainEqual(
      expect.objectContaining({ tabela: "contacts", op: "eq", coluna: "organization_id", valor: ORG }),
    );
  });
});

describe("twins and stacks of numbers", () => {
  it("idsDoContatoEGemeos includes the form that has the number as an extra", async () => {


    const database: Database = {
      contacts: [
        { id: "msg", organization_id: ORG, phone_number: WITHOUT_NONO, is_merged_into: null },
        { id: "dona", organization_id: ORG, phone_number: NUMBER_DO_MAIN, is_merged_into: null },
      ],
      contact_phones: [{ organization_id: ORG, contact_id: "dona", phone_number: WITH_NONO }],
    };

    const ids = await idsDoContatoEGemeos(fakeAdmin(database), ORG, "msg");

    expect(ids).toEqual(expect.arrayContaining(["msg", "dona"]));
  });

  it("contactsDonosDosExtras returns canonical number -> owner, and only live tokens", async () => {
    const database: Database = {
      contacts: [
        { id: "viva", organization_id: ORG, phone_number: NUMBER_DO_MAIN, is_merged_into: null },
        { id: "fundida", organization_id: ORG, phone_number: null, is_merged_into: "viva" },
      ],
      contact_phones: [
        { organization_id: ORG, contact_id: "viva", phone_number: WITH_NONO },
        { organization_id: ORG, contact_id: "fundida", phone_number: "+5511988887777" },
      ],
    };

    const map = await contatosDonosDosExtras(fakeAdmin(database), ORG, [WITHOUT_NONO, "+5511988887777"]);

    expect([...map.entries()]).toEqual([[WITH_NONO, "viva"]]);
  });

  it("contatosDonosDosExtras with an empty list does not consult anything", async () => {
    const filters: Filter[] = [];
    const map = await contatosDonosDosExtras(fakeAdmin(databaseWithOneExtra(null), filters), ORG, []);
    expect(map.size).toBe(0);
    expect(filters).toHaveLength(0);
  });
});

