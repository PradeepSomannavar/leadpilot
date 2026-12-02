import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  comandoDaConversa,
  comPreFiltroDoComando,
  preFiltroDoComando,
  type FatosDoComando,
} from "@/lib/inbox/comando-da-conversa";
import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { listConversationsQuerySchema } from "@/lib/schemas";

class QueryFake {
  readonly pedidos: string[] = [];

  is(column: string, value: null): this {
    this.pedidos.push(`is(${column},${value})`);
    return this;
  }

  not(column: string, operator: "in", value: string): this {
    this.pedidos.push(`not(${column},${operator},${value})`);
    return this;
  }

  in(column: string, values: readonly string[]): this {
    this.pedidos.push(`in(${column},${values.join("|")})`);
    return this;
  }

  eq(column: string, value: string): this {
    this.pedidos.push(`eq(${column},${value})`);
    return this;
  }
}


const WITHOUT_OWNER = "is(assigned_to_user_id,null)";
const NOT_CLOSED = "not(status,in,(closed,archived,resolved))";

function source(path: string): string {
  return readFileSync(join(__dirname, "..", "..", path), "utf8");
}

const ELLIPSIS = [
  {
    arquivo: "app/api/v1/conversations/_handler.ts",


    pedido: /comPreFiltroDoComando\(\s*query\.in\("comando_da_conversa", q\.comando\),\s*q\.comando,?\s*\)/,
  },
  {
    arquivo: "app/api/v1/conversations/counts/route.ts",


    pedido: /comPreFiltroDoComando\(\s*countExact\(\)\.in\("comando_da_conversa", comandosFila\),\s*comandosFila,?\s*\)/,
  },
  {
    arquivo: "app/api/v1/conversations/counts/route.ts",

    pedido: /comPreFiltroDoComando\(\s*countExact\(\)\.eq\("comando_da_conversa", "automatico"\),\s*"automatico",?\s*\)/,
  },
] as const;

describe("command prefilter", () => {
  it("status list MATCHES fn_comando_da_conversa, including `resolved`", () => {
    expect(preFiltroDoComando(["aguardando"])?.statusEncerrados).toEqual([
      "closed",
      "archived",
      "resolved",
    ]);
  });

  it.each([
    [["aguardando"]],
    [["automatico"]],
    [["aguardando", "automatico"]],
    [["aguardando", "ninguem"]],
    [["aguardando", "ninguem", "automatico"]],
  ])(
    "(a/b) command %j requests null owner and all three closed statuses",
    (command) => {
      const query = new QueryFake();
      const returned = comPreFiltroDoComando(query, command);

      expect(returned).toBe(query);
      expect(query.pedidos).toEqual([WITHOUT_OWNER, NOT_CLOSED]);
    },
  );

  it("(a/b) all three code locations request prefilter with the correct command", () => {
    for (const point of ELLIPSIS) {
      expect(source(point.arquivo), `${point.arquivo}: pré-filtro ausente`).toMatch(point.pedido);
    }


    const occurrences = source("app/api/v1/conversations/counts/route.ts").match(
      /comPreFiltroDoComando\(/g,
    );
    expect(occurrences).toHaveLength(2);
  });

  it.each([
    ["vazio (undefined)", undefined],
    ["lista vazia", [] as string[]],
    ["fora do conjunto: humano", ["humano"]],
    ["fora do conjunto: encerrada", ["encerrada"]],
    ["mistura: um dentro, um fora", ["aguardando", "humano"]],
  ])("(c) command %s receives NO filter", (_name, command) => {
    const query = new QueryFake();
    const returned = comPreFiltroDoComando(query, command);

    expect(returned).toBe(query);
    expect(query.pedidos).toEqual([]);
    expect(preFiltroDoComando(command)).toBeNull();
  });

  it("(a) prefilter does not replace the function: it remains in WHERE", () => {


    const query = comPreFiltroDoComando(
      new QueryFake().in("comando_da_conversa", ["aguardando"]),
      ["aguardando"],
    );

    expect(query.pedidos).toEqual([
      "in(comando_da_conversa,aguardando)",
      WITHOUT_OWNER,
      NOT_CLOSED,
    ]);
  });
});

async function callsOfList(command: "aguardando" | "automatico" | "humano") {
  const calls: Array<{ metodo: string; args: unknown[] }> = [];
  const client = {
    from: (table: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(_target, prop) {
            if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
            return (...args: unknown[]) => {
              if (table === "conversations") calls.push({ metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  const ctx = {
    organization_id: "org-1",
    requestId: "req-1",
    actor: { type: "user", id: "user-1" },
  };
  await listConversationsHandler(
    client as never,
    ctx as never,
    listConversationsQuerySchema.parse({ comando: command }),
  );
  return calls;
}

describe("(a/b) list requests prefilter only for the correct command", () => {
  it.each(["aguardando", "automatico"] as const)(
    "command=%s adds both predicates to the list query",
    async (command) => {
      const calls = await callsOfList(command);

      expect(calls).toContainEqual({ metodo: "in", args: ["comando_da_conversa", [command]] });
      expect(calls).toContainEqual({ metodo: "is", args: ["assigned_to_user_id", null] });
      expect(calls).toContainEqual({
        metodo: "not",
        args: ["status", "in", "(closed,archived,resolved)"],
      });
    },
  );

  it("(c) command=humano requests today's query without extra predicates", async () => {
    const calls = await callsOfList("humano");

    expect(calls).toContainEqual({ metodo: "in", args: ["comando_da_conversa", ["humano"]] });
    expect(calls.filter((c) => c.args[0] === "assigned_to_user_id")).toEqual([]);
    expect(calls.filter((c) => c.metodo === "not" && c.args[0] === "status")).toEqual([]);
  });
});

type ConversationRow = FatosDoComando & { id: string };

const NOW = new Date("2026-11-06T12:00:00.000Z");

const BASE: ConversationRow[] = [

  { id: "fechada-sem-dono", status: "closed", assigned_to_user_id: null },
  { id: "arquivada-sem-dono", status: "archived", assigned_to_user_id: null },
  { id: "resolvida-sem-dono", status: "resolved", assigned_to_user_id: null },

  { id: "fechada-com-dono", status: "closed", assigned_to_user_id: "u-ana" },
  { id: "aberta-com-dono", status: "open", assigned_to_user_id: "u-ana" },
  { id: "aberta-com-trava", status: "open", assigned_to_user_id: null, force_human: true },
  { id: "aberta-sem-trava", status: "open", assigned_to_user_id: null },
  {
    id: "aberta-silenciada",
    status: "ai_handling",
    assigned_to_user_id: null,
    bot_silenced_until: "2026-11-06T13:00:00.000Z",
  },
  { id: "grupo-sem-dono", status: "open", assigned_to_user_id: null, is_group: true },
];


function passesInPreFilter(row: ConversationRow, command: readonly string[]): boolean {
  const pre = preFiltroDoComando(command);
  if (!pre) return true;
  if (row.assigned_to_user_id !== null) return false;
  return !pre.statusEncerrados.includes(row.status);
}

function controller(row: ConversationRow): string {
  return comandoDaConversa(row, NOW).comando.quem;
}


function withPreFilter(command: readonly string[]): string[] {
  return BASE.filter(
    (l) => passesInPreFilter(l, command) && command.includes(controller(l)),
  ).map((l) => l.id);
}

function withoutPreFilter(command: readonly string[]): string[] {
  return BASE.filter((l) => command.includes(controller(l))).map((l) => l.id);
}

describe("(d) prefilter + function == function alone", () => {
  it.each([[["aguardando"]], [["automatico"]], [["aguardando", "automatico"]]])(
    "(d) same set for %j",
    (command) => {


      expect(withoutPreFilter(command).length).toBeGreaterThan(0);
      expect(withPreFilter(command)).toEqual(withoutPreFilter(command));
    },
  );

  it("Queue retains locked, silenced and group conversations", () => {
    expect(withoutPreFilter(["aguardando"]).sort()).toEqual([
      "aberta-com-trava",
      "aberta-silenciada",
      "grupo-sem-dono",
    ]);
    expect(withPreFilter(["aguardando"]).sort()).toEqual([
      "aberta-com-trava",
      "aberta-silenciada",
      "grupo-sem-dono",
    ]);
  });

  it("prefilter REJECTS exactly the remaining null-owner-and-open set", () => {
    const rejected = BASE.filter((l) => !passesInPreFilter(l, ["aguardando"])).map((l) => l.id);

    expect(rejected.sort()).toEqual([
      "aberta-com-dono",
      "arquivada-sem-dono",
      "fechada-com-dono",
      "fechada-sem-dono",
      "resolvida-sem-dono",
    ]);
  });
});

describe("(e) counts produce identical numbers", () => {
  it.each([[["aguardando"]], [["automatico"]], [["aguardando", "automatico"]]])(
    "(e) count of %j with and without prefilter",
    (command) => {
      expect(withPreFilter(command).length).toBe(withoutPreFilter(command).length);
      expect(withPreFilter(command).length).toBeGreaterThan(0);
    },
  );

  it("Queue 3 and Automatic 1 in this dataset", () => {
    expect(withPreFilter(["aguardando"])).toHaveLength(3);
    expect(withPreFilter(["automatico"])).toHaveLength(1);
    expect(withPreFilter(["automatico"])).toEqual(["aberta-sem-trava"]);
  });
});
