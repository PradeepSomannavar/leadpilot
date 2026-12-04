
import { describe, expect, it, vi } from "vitest";

import {
  comIdempotencia,
  hashDaColuna,
  hashDoCorpo,
  hashLido,
  JANELA_DA_RESERVA_MS,
  TTL_MS,
} from "@/lib/api/idempotency";

const ORG = "a1b20000-0000-4000-8000-000000000001";
const KEY = "a1b20000-0000-4000-8000-000000000002";
const ENDPOINT = "/api/v1/message-templates";

type Row = Record<string, unknown>;

type StubOptions = {
  linhas?: Row[];

  erroNoInsert?: { code?: string } | null;
  linhasAposColisao?: Row[];
  perdeuAPosse?: boolean;
};

function stub(options: StubOptions = {}) {
  const rows: Row[] = [...(options.linhas ?? [])];
  const events: string[] = [];
  const insertedValues: Row[] = [];
  const updates: Array<{ patch: Row; filtros: Array<[string, unknown]> }> = [];
  const appliedEq: Array<[string, unknown]> = [];
  const appliedGt: Array<[string, unknown]> = [];
  let seq = 0;

  const matches = (
    row: Row,
    filters: Array<[string, unknown]>,
    greaterThan: [string, unknown] | null,
  ): boolean =>
    filters.every(([column, value]) => String(row[column]) === String(value)) &&
    (greaterThan ? String(row[greaterThan[0]]) > String(greaterThan[1]) : true);

  const selection = () => {
    const filters: Array<[string, unknown]> = [];
    let greaterThan: [string, unknown] | null = null;
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        appliedEq.push([column, value]);
        filters.push([column, value]);
        return builder;
      },
      gt: (column: string, value: unknown) => {
        appliedGt.push([column, value]);
        greaterThan = [column, value];
        return builder;
      },
      maybeSingle: async () => ({
        data: rows.find((l) => matches(l, filters, greaterThan)) ?? null,
        error: null,
      }),
    };
    return builder;
  };

  const write = (patch: Row) => {
    const filters: Array<[string, unknown]> = [];
    const apply = (): Row[] => {
      const targets = rows.filter((l) => matches(l, filters, null));
      for (const target of targets) Object.assign(target, patch);
      return targets;
    };
    const builder = {
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      select: () => builder,
      maybeSingle: async () => {
        updates.push({ patch, filtros: [...filters] });
        if (options.perdeuAPosse) return { data: null, error: null };
        const targets = apply();
        return { data: targets[0] ? { id: targets[0].id } : null, error: null };
      },


      then: (onResolve?: ((v: unknown) => unknown) | null) => {
        updates.push({ patch, filtros: [...filters] });
        events.push("recibo");
        apply();
        return Promise.resolve({ data: null, error: null }).then(onResolve ?? ((v) => v));
      },
    };
    return builder;
  };

  const insertion = (row: Row) => {
    const save = async () => {
      events.push("reserva");
      if (options.erroNoInsert) {
        if (options.erroNoInsert.code === "23505" && options.linhasAposColisao) {
          rows.push(...options.linhasAposColisao);
        }
        return { data: null, error: options.erroNoInsert };
      }
      // O índice único é sobre (organization_id, key, endpoint) e NÃO olha
      // `expires_at`: linha vencida também colide — como no Postgres.
      const collides = rows.some(
        (l) =>
          l.organization_id === row.organization_id &&
          l.key === row.key &&
          l.endpoint === row.endpoint,
      );
      if (collides) {
        return {
          data: null,
          error: {
            code: "23505",
            message: "duplicate key value violates unique constraint",
          },
        };
      }
      insertedValues.push(row);
      rows.push({ ...row, id: `linha-${++seq}` });
      return { data: null, error: null };
    };
    const builder = {
      select: () => builder,
      single: save,
      maybeSingle: save,
      then: (onResolve?: ((v: unknown) => unknown) | null) =>
        save().then(onResolve ?? ((v) => v)),
    };
    return builder;
  };

  return {
    db: {
      from: (table: string) =>
        table === "idempotency_keys"
          ? { select: () => selection(), insert: (l: Row) => insertion(l), update: (p: Row) => write(p) }
          : {},
    },
    inseridos: insertedValues,
    atualizacoes: updates,
    eventos: events,
    eqAplicados: appliedEq,
    gtAplicados: appliedGt,
  };
}

const CLOCK = () => new Date("2026-09-14T00:00:00.000Z");
const LIVE_RESERVATION = new Date(CLOCK().getTime() + JANELA_DA_RESERVA_MS).toISOString();
const VALID_RECEIPT = new Date(CLOCK().getTime() + TTL_MS).toISOString();
const EXPIRED_RECEIPT = new Date(CLOCK().getTime() - 1).toISOString();

const BODY = { title: "Boas-vindas" };
const defaultBodyHash = hashDoCorpo(BODY);
const reservationExpires = new Date(CLOCK().getTime() + JANELA_DA_RESERVA_MS).toISOString();
const receiptExpires = new Date(CLOCK().getTime() + TTL_MS).toISOString();


function receipt(over: Partial<Row> = {}): Row {
  return {
    id: "linha-fixture",
    organization_id: ORG,
    key: KEY,
    endpoint: ENDPOINT,
    request_hash: hashDaColuna(defaultBodyHash),
    status_code: 201,
    response_body: { id: "t1" },
    expires_at: VALID_RECEIPT,
    ...over,
  };
}


function reservation(over: Partial<Row> = {}): Row {
  return receipt({ status_code: null, response_body: null, expires_at: LIVE_RESERVATION, ...over });
}

function input(d: ReturnType<typeof stub>, execute: () => Promise<{ resposta: unknown; status: number }>) {
  return {
    db: d.db as never,
    organizationId: ORG,
    endpoint: ENDPOINT,
    chave: KEY,
    corpo: BODY,
    executar: execute,
    agora: CLOCK,
  };
}

describe("comIdempotencia", () => {
  it("(1) without a receipt: RESERVES before the effect and stores a terminal receipt in the SAME row", async () => {
    const d = stub();
    const execute = vi.fn(async () => {
      d.eventos.push("efeito");
      return { resposta: { id: "t1" }, status: 201 };
    });

    const outcome = await comIdempotencia(input(d, execute));

    expect(outcome).toEqual({ tipo: "executou", resposta: { id: "t1" }, status: 201 });
    expect(execute).toHaveBeenCalledTimes(1);


    expect(d.eventos).toEqual(["reserva", "efeito", "recibo"]);
    expect(d.inseridos).toHaveLength(1);
    expect(d.inseridos[0]).toMatchObject({
      organization_id: ORG,
      key: KEY,
      endpoint: ENDPOINT,

      request_hash: hashDaColuna(defaultBodyHash),
      status_code: null,
      response_body: null,
      expires_at: reservationExpires,
    });


    expect(d.atualizacoes).toHaveLength(1);
    expect(d.atualizacoes[0]!.patch).toEqual({
      status_code: 201,
      response_body: { id: "t1" },
      expires_at: receiptExpires,
    });
    expect(d.atualizacoes[0]!.filtros).toEqual([
      ["organization_id", ORG],
      ["key", KEY],
      ["endpoint", ENDPOINT],
      ["request_hash", hashDaColuna(defaultBodyHash)],
    ]);
  });

  it("(2) same key and body: replay without reexecuting or rewriting", async () => {
    const d = stub({ linhas: [receipt()] });
    const execute = vi.fn(async () => ({ resposta: { id: "DUPLICADO" }, status: 201 }));

    const outcome = await comIdempotencia(input(d, execute));

    expect(outcome).toEqual({ tipo: "replay", resposta: { id: "t1" }, status: 201 });
    expect(execute).not.toHaveBeenCalled();
    expect(d.inseridos).toHaveLength(0);
    expect(d.atualizacoes).toHaveLength(0);
  });

  it("(3) the SAME receipt through pg (Buffer) is also replay, not conflict", async () => {
    const bytes = Buffer.from(defaultBodyHash, "hex");
    const d = stub({ linhas: [receipt({ request_hash: bytes })] });
    const execute = vi.fn(async () => ({ resposta: { id: "DUPLICADO" }, status: 201 }));

    const outcome = await comIdempotencia(input(d, execute));

    expect(outcome).toEqual({ tipo: "replay", resposta: { id: "t1" }, status: 201 });
    expect(execute).not.toHaveBeenCalled();
  });

  it("(4) same key with a different body: conflict without reexecuting or overwriting", async () => {
    const d = stub({ linhas: [receipt()] });
    const execute = vi.fn(async () => ({ resposta: { id: "t2" }, status: 201 }));

    const outcome = await comIdempotencia({
      ...input(d, execute),
      corpo: { title: "Outro assunto" },
    });

    expect(outcome).toEqual({ tipo: "conflito" });
    expect(execute).not.toHaveBeenCalled();
    expect(d.inseridos).toHaveLength(0);
  });

  it("(5) validity and tenant filters run in the DATABASE, not afterward in code", async () => {
    const d = stub();
    await comIdempotencia(input(d, async () => ({ resposta: {}, status: 201 })));

    expect(d.gtAplicados).toEqual([["expires_at", CLOCK().toISOString()]]);
    expect(d.eqAplicados).toEqual([
      ["organization_id", ORG],
      ["key", KEY],
      ["endpoint", ENDPOINT],
    ]);
  });

  it("(6) an EXPIRED receipt does not count: expired row becomes a reservation and effect runs", async () => {
    const d = stub({ linhas: [receipt({ expires_at: EXPIRED_RECEIPT })] });
    const execute = vi.fn(async () => {
      d.eventos.push("efeito");
      return { resposta: { id: "t2" }, status: 201 };
    });

    const outcome = await comIdempotencia(input(d, execute));

    expect(outcome).toEqual({ tipo: "executou", resposta: { id: "t2" }, status: 201 });
    expect(execute).toHaveBeenCalledTimes(1);
    const ownership = d.atualizacoes[0]!;
    expect(ownership.patch).toEqual({
      request_hash: hashDaColuna(defaultBodyHash),
      status_code: null,
      response_body: null,
      expires_at: reservationExpires,
    });
    expect(ownership.filtros).toEqual([
      ["id", "linha-fixture"],
      ["expires_at", EXPIRED_RECEIPT],
    ]);
  });

  it("(7) a LIVE reservation in progress returns em_curso without reexecuting: effect is not locked or doubled", async () => {


    const d = stub({ linhas: [reservation()] });
    const execute = vi.fn(async () => ({ resposta: { id: "t2" }, status: 201 }));

    const outcome = await comIdempotencia(input(d, execute));

    expect(outcome).toEqual({ tipo: "em_curso" });
    expect(execute).not.toHaveBeenCalled();
    expect(d.inseridos).toHaveLength(0);
  });

  it("(8) two SIMULTANEOUS requests with the same key execute the effect ONCE", async () => {
    const d = stub();
    const execute = vi.fn(async () => {
      await Promise.resolve();
      return { resposta: { id: "x" }, status: 201 };
    });

    const outcomes = await Promise.all([
      comIdempotencia(input(d, execute)),
      comIdempotencia(input(d, execute)),
    ]);

    expect(execute).toHaveBeenCalledTimes(1);
    expect(d.inseridos).toHaveLength(1);
    expect(outcomes.map((x) => x.tipo).sort()).toEqual(["em_curso", "executou"]);
  });

  it("(9) another request taking ownership between read and write returns em_curso", async () => {
    const d = stub({
      linhas: [receipt({ expires_at: EXPIRED_RECEIPT })],
      perdeuAPosse: true,
    });
    const execute = vi.fn(async () => ({ resposta: { id: "t2" }, status: 201 }));

    const outcome = await comIdempotencia(input(d, execute));

    expect(outcome).toEqual({ tipo: "em_curso" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("(10) 23505 collision with a LIVE receipt appearing at write rereads and classifies instead of 500", async () => {


    const d = stub({ erroNoInsert: { code: "23505" }, linhasAposColisao: [receipt()] });
    const execute = vi.fn(async () => ({ resposta: { id: "t2" }, status: 201 }));

    const outcome = await comIdempotencia(input(d, execute));

    expect(execute).not.toHaveBeenCalled();
    expect(outcome).toEqual({ tipo: "replay", resposta: { id: "t1" }, status: 201 });
  });

  it("(11) a reservation NOT written due to transport error still executes the effect", async () => {


    const d = stub({ erroNoInsert: { code: "08006" } });
    const outcome = await comIdempotencia(
      input(d, async () => ({ resposta: { id: "t1" }, status: 201 })),
    );
    expect(outcome).toEqual({ tipo: "executou", resposta: { id: "t1" }, status: 201 });
  });

  it("(12) a THROWING effect releases the key: error propagates and retry executes", async () => {
    const d = stub();
    const failure = new Error("Error creating template.");

    await expect(
      comIdempotencia(input(d, async () => { throw failure; })),
    ).rejects.toBe(failure);


    expect(d.atualizacoes).toHaveLength(1);
    expect(d.atualizacoes[0]!.patch).toEqual({ expires_at: CLOCK().toISOString() });
    expect(d.atualizacoes[0]!.filtros).toEqual([
      ["organization_id", ORG],
      ["key", KEY],
      ["endpoint", ENDPOINT],
      ["request_hash", hashDaColuna(defaultBodyHash)],
    ]);

    const execute = vi.fn(async () => ({ resposta: { id: "t1" }, status: 201 }));
    const retry = await comIdempotencia(input(d, execute));

    expect(retry).toEqual({ tipo: "executou", resposta: { id: "t1" }, status: 201 });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("the bytea column boundary (request_hash)", () => {
  it("(1) hashDaColuna is the literal PostgREST stores and returns", () => {
    expect(hashDaColuna("abc123")).toBe("\\xabc123");
  });

  it("(2) hashLido normalizes both transports and rejects the rest", () => {
    expect(hashLido("\\xABCDEF")).toBe("abcdef");
    expect(hashLido("abcdef")).toBe("abcdef");
    expect(hashLido(Buffer.from("abcdef", "hex"))).toBe("abcdef");


    expect(hashLido({ inesperado: true })).toBeNull();
    expect(hashLido(null)).toBeNull();
  });
});
