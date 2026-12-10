import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";


function fakeSupabase() {
  const calls: { metodo: string; args: unknown[] }[] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(tLocal, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          calls.push({ metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return { client: { from: () => proxy } as never, chamadas: calls };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

async function run(q: Record<string, unknown>) {
  const { client, chamadas: calls } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...q } as never);
  return calls;
}

const selectOf = (calls: { metodo: string; args: unknown[] }[]) =>
  String(calls.find((c) => c.metodo === "select")?.args[0] ?? "");

function termosDoOr(or: string): { campo: string; op: string; elemento: string }[] {
  const termos: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < or.length; i++) {
    const ch = or[i]!;
    if (inQuotes && ch === "\\") {
      current += ch + or[++i]!;
      continue;
    }
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === "," && !inQuotes) {
      termos.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  termos.push(current);
  const desescapa = (t: string) => t.replace(/\\(.)/g, "$1");
  return termos.map((t) => {
    const m = /^([a-z_]+)\.([a-z]+)\."(.*)"$/.exec(t);
    if (!m) throw new Error(`termo fora do formato esperado: ${t}`);
    const literal = desescapa(m[3]!);
    const el = /^\{"(.*)"\}$/.exec(literal);
    if (!el) throw new Error(`literal de array fora do formato: ${literal}`);
    return { campo: m[1]!, op: m[2]!, elemento: desescapa(el[1]!) };
  });
}

const orsOf = (calls: { metodo: string; args: unknown[] }[]) =>
  calls.filter((c) => c.metodo === "or").map((c) => String(c.args[0]));

describe("listConversationsHandler — filter by label", () => {
  it("match the conversation box OR the contact box, in a single `or`", async () => {
    const calls = await run({ tag: "fidic" });

    expect(orsOf(calls)).toHaveLength(1);
    expect(termosDoOr(orsOf(calls)[0]!)).toEqual([
      { campo: "tags", op: "cs", elemento: "fidic" },
      { campo: "tags_do_contato", op: "cs", elemento: "fidic" },
    ]);


    expect(calls.filter((c) => c.metodo === "contains")).toEqual([]);
  });

  it("marker with comma, parenthesis, key, quotation marks and slash arrives in one piece", async () => {
    const marcador = 'a,b)c{d}"e\\f';
    const [or] = orsOf(await run({ tag: marcador }));

    expect(termosDoOr(or!).map((t) => t.elemento)).toEqual([marcador, marcador]);
  });

  it("SEVERAL labels: AND and OR come out in different OPERATORS (#1274)", async () => {
    const e = orsOf(await run({ tag: ["vip", "orcamento"] }));
    const ou = orsOf(await run({ tag: ["vip", "orcamento"], modo: "ou" }));
    expect(e).toHaveLength(1);
    expect(ou).toHaveLength(1);
    expect(e[0]).toContain("tags.cs.");
    expect(ou[0]).toContain("tags.ov.");
    expect(e[0]).not.toBe(ou[0]);

    for (const or of [e[0]!, ou[0]!]) {
      expect(or).toContain("tags.");
      expect(or).toContain("tags_do_contato.");
    }
  });

  it("no marker in filter, no marker `or`", async () => {
    expect(orsOf(await run({}))).toEqual([]);
  });

  it("list query doesn't change with filter — no inner join", async () => {


    expect(selectOf(await run({ tag: "fidic" }))).toBe(selectOf(await run({})));
    expect(selectOf(await run({ tag: "fidic" }))).not.toContain("!inner");
  });

  it("continues filtering by organization — the new filter does not displace the tenant filter", async () => {
    const calls = await run({ tag: "fidic" });
    expect(
      calls.some(
        (c) => c.metodo === "eq" && c.args[0] === "organization_id" && c.args[1] === "org-1",
      ),
    ).toBe(true);
  });
});
