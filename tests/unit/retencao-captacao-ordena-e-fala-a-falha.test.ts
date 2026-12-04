import { beforeEach, describe, expect, it, vi } from "vitest";

import { podarHistoricoDeCaptacao } from "@/lib/webhooks/retencao-da-captacao";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo",
    INTERNAL_SECRET: "",
    WEBHOOK_LOG_BODY_RETENTION_DAYS: "",
    WEBHOOK_LOG_ROW_RETENTION_DAYS: "",
    LEAD_CAPTURE_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));
const capturou = vi.fn();
vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => capturou(...args),
}));


let answerDelete: { data: { id: string }[]; error: { message: string } | null };

let rowsFile: { id: string; received_at?: string }[] = [];

let ordersRequests: { coluna: string }[] = [];

let batchOrder = 0;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "webhook_lead_captures") {


        let ordered = false;
        const erasing: Record<string, unknown> = {
          delete: () => erasing,
          lt: () => erasing,
          select: () => erasing,
          order: (column: string) => {
            ordered = true;
            ordersRequests.push({ coluna: column });
            return erasing;
          },
          limit: (n: number) => {
            if (!ordered) {
              throw new Error("PGRST109: A 'limit' was applied without an explicit 'order'");
            }
            batchOrder = n;
            return erasing;
          },
          then: (r: (v: unknown) => unknown) => Promise.resolve(answerDelete).then(r),
        };
        return erasing;
      }
      const search: Record<string, unknown> = {
        select: () => search,
        is: () => search,
        lt: () => search,


        lte: () => search,
        order: () => search,
        update: () => search,
        in: () => search,
        delete: () => searchDeleted,
        limit: () => search,
        then: (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: rowsFile, error: null }).then(r),
      };
      const searchDeleted: Record<string, unknown> = {
        select: () => searchDeleted,
        is: () => searchDeleted,
        lt: () => searchDeleted,
        order: () => searchDeleted,
        limit: () => searchDeleted,
        then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
      };
      return search;
    },
  }),
}));

async function database(overwrites?: Partial<typeof answerDelete>) {
  answerDelete = { data: [], error: null, ...overwrites };
  ordersRequests = [];
  batchOrder = 0;
  rowsFile = [];
  const { createAdminClient } = await import("@/lib/supabase/admin");
  return createAdminClient() as never;
}

describe("capture DELETE sorts the batch before limiting it", () => {
  it("send `order` by primary key, and in ascending order", async () => {
    const admin = await database({ data: [{ id: "c1" }] });
    await podarHistoricoDeCaptacao(admin, { diasBrutos: "365" });
    expect(ordersRequests).toEqual([{ coluna: "id" }]);
  });

  it("orders BEFORE limiting — stuntman refuses `limit` without `order` (PGRST109)", async () => {
    const admin = await database({ data: [{ id: "c1" }] });
    const r = await podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 7 });


    expect(r.apagadas).toBe(1);
    expect(batchOrder).toBe(7);
  });

  it("order leaves drainage REPRODUCABLE: two batches of the same clipping, same order", async () => {
    const admin = await database({ data: [{ id: "c1" }] });
    await podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 500 });
    const first = JSON.stringify(ordersRequests);
    ordersRequests = [];
    await podarHistoricoDeCaptacao(admin, { diasBrutos: "365", lote: 500 });
    expect(JSON.stringify(ordersRequests)).toBe(first);
  });
});

describe("the DELETE failure goes up — it doesn't become `apagadas: 0`", () => {
  it("propagates the bank's message, with the table name in front", async () => {
    const admin = await database({
      error: { message: "permission denied for table webhook_lead_captures" },
    });
    await expect(podarHistoricoDeCaptacao(admin, { diasBrutos: "365" })).rejects.toThrow(
      /webhook_lead_captures: permission denied/,
    );
  });

  it("DOES NOT return a success result — the caller cannot read `apagadas: 0`", async () => {
    const admin = await database({ error: { message: "connection reset by peer" } });
    await expect(podarHistoricoDeCaptacao(admin, { diasBrutos: "365" })).rejects.toBeInstanceOf(
      Error,
    );
  });
});

describe("the cron handler — the capture failure comes out through the same channel as the sisters", () => {
  beforeEach(() => {
    auditou.mockClear();
    capturou.mockClear();
  });


  async function callCron(): Promise<Response> {
    const { GET } = await import("@/app/api/v1/cron/webhook-log-retention/route");
    return GET({
      url: "http://localhost/api/v1/cron/webhook-log-retention",
      headers: new Headers({ authorization: "Bearer segredo" }),
    } as never);
  }

  it("round in a day responds 200 and the capture erased what came", async () => {
    await database({ data: [{ id: "c1" }, { id: "c2" }] });
    const answer = await callCron();
    expect(answer.status).toBe(200);
    const body = (await answer.json()) as { data: { captacao: { apagadas: number } } };
    expect(body.data.captacao.apagadas).toBe(2);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("bank refuses DELETE: line `falhou` ENTERS the track", async () => {
    await database({ error: { message: "permission denied for table webhook_lead_captures" } });
    await callCron();
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { falhou: true, poda: "webhook_lead_captures" },
    });
  });

  it("bank refuses DELETE: the round responds 500, like the sisters", async () => {
    await database({ error: { message: "connection reset by peer" } });
    rowsFile = [{ id: "e1", received_at: "2026-01-01T00:00:00.000000+00:00" }];
    const answer = await callCron();
    expect(answer.status).toBe(500);
    const body = (await answer.json()) as {
      error: { code: string; details: { arquivo_forense: { esvaziadas: number } } };
    };
    expect(body.error.code).toBe("internal_error");


    expect(body.error.details.arquivo_forense.esvaziadas).toBe(1);
  });

  it("bank refuses DELETE: Sentry is called", async () => {
    await database({ error: { message: "connection reset by peer" } });
    await callCron();
    await new Promise((r) => setTimeout(r, 0));
    expect(capturou).toHaveBeenCalledTimes(1);
    expect((capturou.mock.calls[0]?.[0] as Error).message).toMatch(/webhook_lead_captures/);
  });
});
