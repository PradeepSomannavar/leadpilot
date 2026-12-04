import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import type { ContactListQueryParams } from "@/lib/schemas/contacts";

type Row = Record<string, string | boolean | null>;
const ORG = "11111111-1111-4111-8111-111111111111";
const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "operador" },
  requestId: "pagina",
};


function conditions(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let betweenQuotes = false;
  let escapado = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escapado) {
      escapado = false;
      continue;
    }
    if (betweenQuotes && ch === "\\") {
      escapado = true;
      continue;
    }
    if (ch === '"') betweenQuotes = !betweenQuotes;
    if (betweenQuotes) continue;
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (betweenQuotes || depth !== 0) throw new Error("Filtro desbalanceado");
  parts.push(text.slice(start));
  return parts;
}

function home(row: Row, filter: string): boolean {
  if (filter.startsWith("and(")) {
    return conditions(filter.slice(4, -1)).every((part) => home(row, part));
  }
  const [column, op, ...rest] = filter.split(".");
  const bruto = rest.join(".");
  const value = bruto.startsWith('"') ? bruto.slice(1, -1).replace(/\\(.)/gs, "$1") : bruto;
  const current = row[column!];
  if (op === "is" && value === "null") return current === null;

  if (current === null) return false;
  if (op === "eq") return current === value;
  if (op === "gt") return String(current) > value;
  if (op === "lt") return String(current) < value;
  throw new Error(`Operador não implementado no dublê: ${op}`);
}

function database(rows: Row[]): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ coluna: string; asc: boolean; nulosPrimeiro: boolean }> = [];
      let ceiling = Infinity;
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return query;
        },
        is(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return query;
        },
        in: () => query,
        gt(column: string, value: string) {
          filters.push((row) => row[column] !== null && String(row[column]) > value);
          return query;
        },
        lt(column: string, value: string) {
          filters.push((row) => row[column] !== null && String(row[column]) < value);
          return query;
        },
        or(expression: string) {
          const parts = conditions(expression);
          filters.push((row) => parts.some((part) => home(row, part)));
          return query;
        },
        order(column: string, options: { ascending: boolean; nullsFirst?: boolean }) {
          orders.push({ coluna: column, asc: options.ascending, nulosPrimeiro: options.nullsFirst ?? false });
          return query;
        },
        limit(n: number) {
          ceiling = n;
          return query;
        },
        then(resolve: (value: unknown) => unknown) {
          const data =
            table === "contacts" ? rows.filter((row) => filters.every((f) => f(row))) : [];
          data.sort((a, b) => {
            for (const order of orders) {
              const av = a[order.coluna];
              const bv = b[order.coluna];
              if (av === bv) continue;
              if (av === null) return order.nulosPrimeiro ? -1 : 1;
              if (bv === null) return order.nulosPrimeiro ? 1 : -1;
              return (String(av) < String(bv) ? -1 : 1) * (order.asc ? 1 : -1);
            }
            return 0;
          });
          return Promise.resolve({ data: data.slice(0, ceiling), error: null }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

function contact(n: number, fields: Partial<Row> = {}): Row {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    organization_id: ORG,
    kind: "person",
    is_merged_into: null,
    is_personal: false,
    cpf_encrypted: null,
    last_activity_at: null,
    display_name: null,
    ...fields,
  };
}

async function allPages(
  rows: Row[],
  parameters: ContactListQueryParams,
): Promise<string[]> {
  const customer = database(rows);
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await listContactsHandler(customer, ctx, { ...parameters, limit: 1, cursor });
    ids.push(...r.contacts.map((c) => c.id));
    if (!r.has_more) return ids;
    cursor = r.cursor!;
  }
  throw new Error("A paginação não terminou");
}

describe("the contact cursor passes through the filled and null values", () => {
  it.each(["asc", "desc"] as const)(
    "includes those who have no activity, in %s order and without repeating IDs",
    async (direction) => {
      const rows = [
        contact(1, { last_activity_at: "2026-11-01T00:00:00.000Z" }),
        contact(2, { last_activity_at: "2026-11-02T00:00:00.000Z" }),
        contact(3),
        contact(4),
        contact(5, { organization_id: "outra-organizacao" }),
      ];

      const ids = await allPages(rows, {
        order_by: "last_activity_at",
        order_dir: direction,
      });

      const order = direction === "asc" ? [1, 2, 3, 4] : [2, 1, 4, 3];
      expect(ids).toEqual(order.map((n) => contact(n).id));
    },
  );

  it("empty name is paged before the filled name and NULL", async () => {
    const rows = [
      contact(1, { display_name: "" }),
      contact(2, { display_name: "" }),
      contact(3, { display_name: "Ana" }),
      contact(4),
    ];

    expect(await allPages(rows, { order_by: "display_name", order_dir: "asc" })).toEqual(
      rows.map((c) => c.id),
    );
  });

  it("name with comma, parentheses, quotation marks and slash remains a cursor value", async () => {
    const name = 'Silva, "Maria" (Equipe \\ Sul)';
    const rows = [
      contact(1, { display_name: name }),
      contact(2, { display_name: name }),
      contact(3),
    ];

    expect(await allPages(rows, { order_by: "display_name", order_dir: "asc" })).toEqual(
      rows.map((c) => c.id),
    );
  });

  it.each([0, { nome: "Ana" }])(
    "refuses a cursor value with invalid type (%j)",
    async (sort) => {
      const cursor = Buffer.from(JSON.stringify({ sort, id: contact(1).id })).toString("base64url");

      await expect(listContactsHandler(database([]), ctx, { cursor })).rejects.toMatchObject({
        status: 400,
        code: "invalid_cursor",
      });
    },
  );
});
