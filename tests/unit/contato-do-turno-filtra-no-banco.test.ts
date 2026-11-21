import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

interface Chamada {
  tabela: string;
  metodo: string;
  args: unknown[];
}

/** Dublê que registra a cadeia POR TABELA e conta as idas ao banco. */
function fakeSupabase() {
  const chamadas: Chamada[] = [];
  const consultas: string[] = [];
  const client = {
    from: (tabela: string) => {
      consultas.push(tabela);
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
            }
            return (...args: unknown[]) => {
              chamadas.push({ tabela, metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  return { client: client as never, chamadas, consultas };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

const CONTATO = "22222222-2222-4222-8222-222222222222";

async function listar(query: Record<string, unknown>) {
  const { client, chamadas, consultas } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...query } as never);
  return { chamadas, consultas };
}

const emConversas = (c: Chamada[], metodo: string) =>
  c.filter((x) => x.tabela === "conversations" && x.metodo === metodo);

const indice = (c: Chamada[], metodo: string, args: string) =>
  c.findIndex((x) => x.tabela === "conversations" && x.metodo === metodo && x.args.join(":") === args);

describe("o filtro de contato vira predicado de consulta", () => {
  it("⭐ com `contact_id`, a consulta pede ao banco só as conversas dele", async () => {
    const { chamadas } = await listar({ contact_id: CONTATO });
    const eqs = emConversas(chamadas, "eq").map((x) => x.args.join(":"));
    expect(eqs).toContain(`contact_id:${CONTATO}`);
  });

  it("CONTROLE: sem `contact_id`, nenhum predicado de contato é emitido", async () => {
    // Sem este caso, um handler que filtrasse SEMPRE passaria no de cima — e a
    // lista da organização inteira sumiria da tela para todo mundo.
    const { chamadas } = await listar({});
    const eqs = emConversas(chamadas, "eq").map((x) => x.args.join(":"));
    expect(eqs).not.toContain(`contact_id:${CONTATO}`);
    expect(eqs.some((e) => e.startsWith("contact_id:"))).toBe(false);
  });

  it("⛔ o predicado COMPÕE sobre a consulta que já filtra a organização", async () => {
    const { chamadas, consultas } = await listar({ contact_id: CONTATO });
    const eqs = emConversas(chamadas, "eq").map((x) => x.args.join(":"));
    expect(eqs).toContain("organization_id:org-1");
    expect(eqs).toContain(`contact_id:${CONTATO}`);
    // E saiu na MESMA consulta: uma ida só a `conversations`.
    expect(consultas.filter((t) => t === "conversations")).toHaveLength(1);
  });

  it("⭐ o predicado sai NA MESMA consulta que o `.limit` — o cursor descreve o contato", async () => {
    const { chamadas, consultas } = await listar({ contact_id: CONTATO });
    expect(indice(chamadas, "eq", `contact_id:${CONTATO}`)).toBeGreaterThanOrEqual(0);
    expect(chamadas.filter((x) => x.tabela === "conversations" && x.metodo === "limit")).toHaveLength(1);
    expect(consultas.filter((t) => t === "conversations")).toHaveLength(1);
  });

  it("combina com os demais filtros em vez de competir com eles", async () => {
    const { chamadas } = await listar({ contact_id: CONTATO, unread: true, status: ["open"] });
    const eqs = emConversas(chamadas, "eq").map((x) => x.args.join(":"));
    expect(eqs).toContain("organization_id:org-1");
    expect(eqs).toContain(`contact_id:${CONTATO}`);
    // `status` chega como LISTA e sai por `.in` (um valor vira lista de um),
    // e `unread` por `.gt` — são outras cadeias da MESMA query.
    const ins = emConversas(chamadas, "in");
    expect(ins.map((x) => x.args[0])).toContain("status");
    expect(JSON.stringify(ins.find((x) => x.args[0] === "status")?.args)).toContain("open");
    const gts = emConversas(chamadas, "gt").map((x) => x.args.join(":"));
    expect(gts).toContain("unread_count_for_assignee:0");
  });
});
