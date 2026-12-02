import { describe, expect, it, vi } from "vitest";

import { podarArquivoDeWebhooks } from "@/lib/channels/retencao-do-arquivo";

interface Call {
  tabela: string;
  op: string;
  valores?: Record<string, unknown>;
  ids?: string[];

  ate?: string;

  ehNulo?: string[];

  ordem?: { coluna: string; ascending?: boolean };
}

const row = (id: string, received_at: string) => ({ id, received_at });


function fakeAdmin(
  opts: {
    alvos?: { id: string; received_at: string }[];
    apagadas?: { id: string }[];
    esvaziadas?: { id: string }[];
  } = {},
) {
  const calls: Call[] = [];
  const admin = {
    from(table: string) {
      const ctx: Call = { tabela: table, op: "" };
      const q: Record<string, unknown> = {
        select() { if (!ctx.op) ctx.op = "select"; return q; },
        is(column: string) { (ctx.ehNulo ??= []).push(column); return q; },
        lt() { return q; },
        lte(cLocal: string, value: string) { ctx.ate = value; return q; },
        order(column: string, o?: { ascending?: boolean }) {
          ctx.ordem = { coluna: column, ascending: o?.ascending };
          return q;
        },
        in(cLocal: string, ids: string[]) { ctx.ids = ids; return q; },
        update(values: Record<string, unknown>) { ctx.op = "update"; ctx.valores = values; return q; },
        delete() { ctx.op = "delete"; return q; },
        limit() {
          calls.push(ctx);
          return ctx.op === "delete"
            ? Promise.resolve({ data: opts.apagadas ?? [], error: null })
            : Promise.resolve({ data: opts.alvos ?? [], error: null });
        },
        then(response: (v: unknown) => unknown) {
          calls.push(ctx);
          return Promise.resolve({
            data: ctx.op === "update" ? (opts.esvaziadas ?? []) : null,
            error: null,
          }).then(response);
        },
      };
      return q;
    },
  };
  return { admin: admin as never, chamadas: calls };
}

const TWO = [row("a", "2026-01-01T10:00:00.000Z"), row("b", "2026-01-02T10:00:00.000Z")];

describe("pruning empties, but does not erase what is still useful", () => {
  it("discard the THREE heavy columns and nothing else", async () => {
    const { admin, chamadas: calls } = fakeAdmin({ alvos: TWO });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });

    const update = calls.find((c) => c.op === "update");
    expect(update?.valores).toMatchObject({ raw_body: null, payload_parsed: null, headers: null });
    expect(Object.keys(update?.valores ?? {}).sort()).toEqual(
      ["archived_at", "headers", "payload_parsed", "raw_body"],
    );
  });

  it("stamps `archived_at` — without it, NULL becomes ambiguous", async () => {


    const { admin, chamadas: calls } = fakeAdmin({ alvos: [row("a", "2026-01-01T10:00:00.000Z")] });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(calls.find((c) => c.op === "update")?.valores?.archived_at).toBeTypeOf("string");
  });

  it("does not write anything when there is no old line", async () => {


    const { admin, chamadas: calls } = fakeAdmin({ alvos: [] });
    const r = await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(r.esvaziadas).toBe(0);
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });
});

describe("the update filter cannot travel in the URL", () => {
  it("NEVER send a list of ids — this is what returned 414 and stopped pruning", async () => {
    const { admin, chamadas: calls } = fakeAdmin({ alvos: TWO });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    const update = calls.find((c) => c.op === "update");


    expect(update).toBeDefined();
    expect(update?.ids).toBeUndefined();
  });

  it("cuts by the date of the LAST line of the batch, as the bank returned it", async () => {
    const { admin, chamadas: calls } = fakeAdmin({
      alvos: [
        row("a", "2026-01-01T10:00:00.123456+00:00"),
        row("b", "2026-01-02T10:00:00.654321+00:00"),
      ],
    });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(calls.find((c) => c.op === "update")?.ate).toBe("2026-01-02T10:00:00.654321+00:00");
  });

  it("repeats the choice predicate — line already emptied is not written again", async () => {
    const { admin, chamadas: calls } = fakeAdmin({ alvos: TWO });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(calls.find((c) => c.op === "update")?.ehNulo).toEqual(["archived_at"]);
  });

  it("the choice is ordered by received_at CRESCENT — this is what makes the update ceiling the lot", async () => {
    const { admin, chamadas: calls } = fakeAdmin({ alvos: TWO });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(calls.find((c) => c.op === "select")?.ordem).toEqual({
      coluna: "received_at",
      ascending: true,
    });
  });

  it("count what RETURNED, not what you asked for", async () => {


    const { admin } = fakeAdmin({
      alvos: TWO,
      esvaziadas: [{ id: "a" }, { id: "b" }, { id: "c" }],
    });
    const r = await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(r.esvaziadas).toBe(3);
  });
});

describe("the lot is what prevents pruning from knocking down the entrance", () => {
  it("ask for the MAXIMUM batch size", async () => {
    const { admin } = fakeAdmin({
      alvos: Array.from({ length: 3 }, (_, i) => row(`x${i}`, `2026-01-0${i + 1}T10:00:00.000Z`)),
    });
    const r = await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 3 });


    expect(r.temMais).toBe(true);
  });

  it("slack batch means empty queue", async () => {
    const { admin } = fakeAdmin({ alvos: [row("x", "2026-01-01T10:00:00.000Z")] });
    const r = await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 500 });
    expect(r.temMais).toBe(false);
  });
});

describe("bank failure in SEARCH does not knock down the round", () => {
  it("error when choosing returns zero, does not launch", async () => {
    const admin = {
      from: () => ({
        select: () => ({ is: () => ({ lt: () => ({ order: () => ({
          limit: () => Promise.resolve({ data: null, error: { message: "timeout" } }),
        }) }) }) }),
      }),
    } as never;
    const notice = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }))
      .resolves.toMatchObject({ esvaziadas: 0, apagadas: 0 });
    notice.mockRestore();
  });
});
