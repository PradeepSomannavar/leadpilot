import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  conversasVisiveisDosCasos,
  lerChamado,
  listarChamados,
} from "@/lib/escalacao/chamados";

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const CONV_MY = "bbbbbbbb-0000-4000-8000-00000000000b";
const CONV_ALHEIA = "cccccccc-0000-4000-8000-00000000000c";
const CASE_MY = "dddddddd-0000-4000-8000-00000000000d";
const CASE_ALHEIO = "eeeeeeee-0000-4000-8000-00000000000e";

type Row = Record<string, unknown>;

interface Query {
  tabela: string;
  colunas: string;
  eqs: Array<[string, unknown]>;
  ins: Array<[string, unknown[]]>;
}

function databaseFake(tables: Record<string, Row[]>) {
  const queries: Query[] = [];

  function from(table: string) {
    const query: Query = { tabela: table, colunas: "", eqs: [], ins: [] };
    let count = false;

    const rows = () =>
      (tables[table] ?? []).filter(
        (row) =>
          query.eqs.every(([column, value]) => row[column] === value) &&
          query.ins.every(([column, values]) => values.includes(row[column])),
      );
    const result = () =>
      count
        ? { data: null, count: rows().length, error: null }
        : { data: rows(), count: null, error: null };

    const chain = {
      select(columns: string, opts?: { count?: string; head?: boolean }) {
        query.colunas = columns;
        count = opts?.head === true;
        queries.push(query);
        return chain;
      },
      eq(column: string, value: unknown) {
        query.eqs.push([column, value]);
        return chain;
      },
      in(column: string, values: unknown[]) {
        query.ins.push([column, values]);
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (accept: (value: unknown) => unknown) => Promise.resolve(result()).then(accept),
    };
    return chain;
  }

  return { cliente: { from } as unknown as SupabaseClient, consultas: queries };
}

function caseFixture(id: string, conversationId: string, name: string): Row {
  return {
    id,
    organization_id: ORG,
    title: `Caso ${name}`,
    summary: "Cliente pediu desconto",
    blocker: "Alçada",
    status: "awaiting_human",
    kind: "negociacao",
    source: "agent",
    opened_at: "2026-09-16T10:00:00.000Z",
    closed_at: null,
    conversation_id: conversationId,
    conversations: { contacts: { name: name, phone_number: "+5511999998888" } },
  };
}

function databaseOfOneAttendantRestricted() {
  return databaseFake({
    agent_cases: [
      caseFixture(CASE_MY, CONV_MY, "Joana"),
      caseFixture(CASE_ALHEIO, CONV_ALHEIA, "Pedro"),
    ],
    agent_case_events: [],
    conversations: [{ id: CONV_MY, organization_id: ORG }],
  });
}

describe("listCalls cuts through the conversation", () => {
  it("the case whose conversation RLS hides disappears from the list", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const { chamados: calls } = await listarChamados(customer, ORG, {
      estado: "abertos",
      visiveisPara: [CONV_MY],
    });

    expect(
      calls.map((c) => c.id),
      "a fila entregou o caso de uma conversa que a RLS esconde — com o nome e o telefone do contato junto",
    ).toEqual([CASE_MY]);
  });

  it("the open count only counts what the person can open", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const { abertos: open } = await listarChamados(customer, ORG, {
      estado: "abertos",
      visiveisPara: [CONV_MY],
    });



    expect(open).toBe(1);
  });

  it('with "all" it doesn\'t filter anything — it\'s the MCP and engine contract', async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const { chamados: calls, abertos: open } = await listarChamados(customer, ORG, {
      estado: "abertos",
      visiveisPara: "todas",
    });



    expect(calls.map((c) => c.id).sort()).toEqual([CASE_MY, CASE_ALHEIO].sort());
    expect(open).toBe(2);
  });

  it("empty set returns empty queue, not the entire queue", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const { chamados: calls, abertos: open } = await listarChamados(customer, ORG, {
      estado: "abertos",
      visiveisPara: [],
    });

    expect(calls).toEqual([]);
    expect(open).toBe(0);
  });

  it("without parameter fails CLOSED — never returning everything", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    await expect(
      // @ts-expect-error — `visiveisPara` is required on purpose: if this
      // directive becomes unused, someone added a default and `tsc` fails here.
      listarChamados(customer, ORG, { estado: "abertos" }),
    ).rejects.toThrow(/visiveisPara/);
  });
});

describe("read Call cuts through the conversation", () => {
  it("the case of visible conversation opens", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const called = await lerChamado(customer, ORG, CASE_MY, { visiveisPara: [CONV_MY] });

    expect(called?.id).toBe(CASE_MY);
    expect(called?.contact_name).toBe("Joana");
  });

  it("the case that EXISTS but whose conversation the RLS hides returns null — the same null as a non-existent case", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const hidden = await lerChamado(customer, ORG, CASE_ALHEIO, { visiveisPara: [CONV_MY] });
    const nonexistent = await lerChamado(customer, ORG, "ffffffff-0000-4000-8000-00000000000f", {
      visiveisPara: [CONV_MY],
    });



    expect(hidden).toBeNull();
    expect(nonexistent).toBeNull();
  });

  it('with "all" the other person\'s case opens — the AI agent does not lose range', async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    const called = await lerChamado(customer, ORG, CASE_ALHEIO, { visiveisPara: "todas" });

    expect(called?.id).toBe(CASE_ALHEIO);
  });

  it("without the parameter CLOSED failure", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    await expect(
      // @ts-expect-error — same reason as the list: the type forces the caller to
      // declare which side it is on.
      lerChamado(customer, ORG, CASE_MY),
    ).rejects.toThrow(/visiveisPara/);
  });
});

describe("conversationsVisiveisDosCasos asks the bank who sees what", () => {
  it("returns only the conversations that the session sees", async () => {
    const { cliente: customer } = databaseOfOneAttendantRestricted();

    expect(await conversasVisiveisDosCasos(customer, ORG)).toEqual([CONV_MY]);
  });

  it("the gate is the `conversations` table, not `agent_cases`", async () => {
    const { cliente: customer, consultas: queries } = databaseOfOneAttendantRestricted();

    await conversasVisiveisDosCasos(customer, ORG);

    expect(queries.map((c) => c.tabela)).toContain("conversations");
    expect(queries.every((c) => c.eqs.some(([col, v]) => col === "organization_id" && v === ORG))).toBe(
      true,
    );
  });

  it("with a named case, the universe is just that case — not the entire organization", async () => {
    const { cliente: customer, consultas: queries } = databaseOfOneAttendantRestricted();

    expect(await conversasVisiveisDosCasos(customer, ORG, { caseId: CASE_ALHEIO })).toEqual([]);



    const ofCases = queries.find((c) => c.tabela === "agent_cases");
    expect(ofCases?.eqs).toContainEqual(["id", CASE_ALHEIO]);
  });

  it("organization with no case returns empty set without going to `conversations`", async () => {
    const { cliente: customer, consultas: queries } = databaseFake({ agent_cases: [], conversations: [] });

    expect(await conversasVisiveisDosCasos(customer, ORG)).toEqual([]);
    expect(queries.map((c) => c.tabela)).not.toContain("conversations");
  });
});
