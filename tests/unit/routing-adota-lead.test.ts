import { describe, expect, it } from "vitest";

import { adotarLeadsDoContato } from "@/lib/routing/worker";

interface Call {
  tabela: string;
  filtros: Record<string, unknown>;
  valores?: Record<string, unknown>;
}

function clientDouble(updated: Array<{ id: string }>, error: { message: string } | null = null) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | undefined;
      const chain: Record<string, unknown> = {
        update(v: Record<string, unknown>) {
          values = v;
          return chain;
        },
        eq(col: string, val: unknown) {
          filters[`eq:${col}`] = val;
          return chain;
        },
        is(col: string, val: unknown) {
          filters[`is:${col}`] = val;
          return chain;
        },
        select() {
          calls.push({ tabela: table, filtros: filters, valores: values });
          return Promise.resolve({ data: error ? null : updated, error: error });
        },
      };
      return chain;
    },
  };
  return { client, chamadas: calls };
}

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const ATTENDANT = "33333333-3333-4333-8333-333333333333";

describe("rotation adopts the contact's lead", () => {
  it("only touches an open lead, from the contact, and without any type of owner", async () => {
    const { client, chamadas: calls } = clientDouble([{ id: "lead-1" }]);
    const n = await adotarLeadsDoContato(client as never, ORG, CONTACT, ATTENDANT);

    expect(n).toBe(1);
    const c = calls[0]!;
    expect(c.tabela).toBe("crm_leads");

    expect(c.filtros["eq:organization_id"]).toBe(ORG);
    expect(c.filtros["eq:contact_id"]).toBe(CONTACT);

    expect(c.filtros["eq:status"]).toBe("open");


    expect(
      c.filtros["is:owner_user_id"],
      "sem esta condição o rodízio reatribui a carteira do colega a cada mensagem nova",
    ).toBe(null);
    expect(
      c.filtros["is:owner_agent_id"],
      "sem esta condição o rodízio arranca o lead que a IA está tocando",
    ).toBe(null);
  });

  it("writes owner_kind together with owner_user_id", async () => {


    const { client, chamadas: calls } = clientDouble([{ id: "lead-1" }]);
    await adotarLeadsDoContato(client as never, ORG, CONTACT, ATTENDANT);
    expect(calls[0]!.valores?.owner_user_id).toBe(ATTENDANT);
    expect(calls[0]!.valores?.owner_kind).toBe("user");
  });

  it("conversation without contact does not become a query", async () => {
    const { client, chamadas: calls } = clientDouble([]);
    expect(await adotarLeadsDoContato(client as never, ORG, null, ATTENDANT)).toBe(0);
    expect(calls).toEqual([]);
  });

  it("bank failure does not overturn the attribution, which has already happened", async () => {
    const { client } = clientDouble([], { message: "boom" });
    await expect(adotarLeadsDoContato(client as never, ORG, CONTACT, ATTENDANT)).resolves.toBe(0);
  });
});
