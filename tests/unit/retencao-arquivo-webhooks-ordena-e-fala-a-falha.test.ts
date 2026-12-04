import { beforeEach, describe, expect, it, vi } from "vitest";

import { ErroAoApagarLinhasVelhas, podarArquivoDeWebhooks } from "@/lib/channels/retencao-do-arquivo";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo",
    INTERNAL_SECRET: "",
    WEBHOOK_LOG_BODY_RETENTION_DAYS: 7,
    WEBHOOK_LOG_ROW_RETENTION_DAYS: 90,
    LEAD_CAPTURE_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));
const capturou = vi.fn();
vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => capturou(...args),
}));


let answerDeleteFile: { data: { id: string }[]; error: { message: string } | null };

let rowsFile: { id: string; received_at: string }[] = [];

let answerDeleteCapture: { data: { id: string }[]; error: { message: string } | null };

let ordersRequests: { tabela: string; coluna: string; lote: number; apagando: boolean }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const file = table === "webhook_events_log";
      const answerDelete = () => (file ? answerDeleteFile : answerDeleteCapture);
      const answerSearch = () => ({ data: rowsFile, error: null });


      let ordered = false;


      const record: { coluna: string; lote: number } = { coluna: "", lote: 0 };
      let erasing = false;
      const chain: Record<string, unknown> = {
        delete: () => {
          erasing = true;
          return chain;
        },
        lt: () => chain,
        lte: () => chain,
        is: () => chain,
        in: () => chain,
        update: () => chain,
        select: () => chain,
        order: (column: string) => {
          ordered = true;
          record.coluna = column;
          ordersRequests.push({ tabela: table, ...record, apagando: erasing });
          return chain;
        },
        limit: (n: number) => {
          if (!ordered) {
            throw new Error("PGRST109: A 'limit' was applied without an explicit 'order'");
          }


          for (let i = ordersRequests.length - 1; i >= 0; i -= 1) {
            const o = ordersRequests[i];
            if (o && o.tabela === table) {
              o.lote = n;
              break;
            }
          }
          return chain;
        },
        then: (r: (v: unknown) => unknown) => {
          const answer = erasing ? answerDelete() : answerSearch();
          return Promise.resolve(answer).then(r);
        },
      };
      return chain;
    },
  }),
}));

async function database(overwrites?: {
  arquivo?: Partial<typeof answerDeleteFile>;
  captacao?: Partial<typeof answerDeleteCapture>;
}) {
  answerDeleteFile = { data: [], error: null, ...overwrites?.arquivo };
  answerDeleteCapture = { data: [], error: null, ...overwrites?.captacao };
  rowsFile = [];
  ordersRequests = [];
  const { createAdminClient } = await import("@/lib/supabase/admin");
  return createAdminClient() as never;
}

describe("DELETE the webhooks file sorts the batch before limiting it", () => {
  it("send `order` by primary key, and in ascending order", async () => {
    const admin = await database({ arquivo: { data: [{ id: "e1" }] } });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 });
    expect(ordersRequests.filter((o) => o.apagando)).toEqual([
      { tabela: "webhook_events_log", coluna: "id", lote: 500, apagando: true },
    ]);
  });

  it("orders BEFORE limiting — stuntman refuses `limit` without `order` (PGRST109)", async () => {
    const admin = await database({ arquivo: { data: [{ id: "e1" }, { id: "e2" }] } });
    const r = await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 7 });
    expect(r.apagadas).toBe(2);
    const doFile = ordersRequests.find((o) => o.apagando);
    expect(doFile?.lote).toBe(7);
  });

  it("order leaves drainage REPRODUCABLE: two batches of the same clipping, same order", async () => {
    const admin = await database({ arquivo: { data: [{ id: "e1" }] } });
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 500 });
    const first = ordersRequests.filter((o) => o.apagando);
    expect(first.length).toBeGreaterThan(0);
    ordersRequests = [];
    await podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90, lote: 500 });
    expect(ordersRequests.filter((o) => o.apagando)).toEqual(first);
  });
});

describe("the DELETE failure goes up — it doesn't become `apagadas: 0`", () => {
  it("propagates the bank's message, with the table name in front", async () => {
    const admin = await database({
      arquivo: { error: { message: "permission denied for table webhook_events_log" } },
    });
    await expect(
      podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }),
    ).rejects.toThrow(/webhook_events_log: permission denied/);
  });

  it("DOES NOT return a success result — the caller cannot read `apagadas: 0`", async () => {
    const admin = await database({ arquivo: { error: { message: "connection reset by peer" } } });
    await expect(
      podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }),
    ).rejects.toBeInstanceOf(Error);
  });

  it("loads what step 1 ALREADY emptied — the round does not lose the work done", async () => {
    const admin = await database({
      arquivo: { error: { message: "permission denied" } },
    });
    rowsFile = Array.from({ length: 3 }, (_, i) => ({
      id: `e${i}`,
      received_at: `2026-01-0${i + 1}T10:00:00.000Z`,
    }));
    const error = await podarArquivoDeWebhooks(admin, {
      diasComCorpo: 7,
      diasParaApagar: 90,
      lote: 3,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErroAoApagarLinhasVelhas);
    const parcial = (error as InstanceType<typeof ErroAoApagarLinhasVelhas>).parcial;
    expect(parcial.esvaziadas).toBe(3);
    expect(parcial.apagadas).toBe(0);
  });

  it("the SEARCH failure continues to return zero — only DELETE is irreversible", async () => {
    const admin = {
      from: () => ({
        select: () => ({
          is: () => ({
            lt: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: null, error: { message: "timeout" } }),
              }),
            }),
          }),
        }),
      }),
    } as never;
    const notice = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      podarArquivoDeWebhooks(admin, { diasComCorpo: 7, diasParaApagar: 90 }),
    ).resolves.toMatchObject({ esvaziadas: 0, apagadas: 0, temMais: false });
    notice.mockRestore();
  });
});

describe("the cron handler — the file failure comes out through the same channel as its sisters", () => {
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

  it("round on time responds 200 and pruning the file deleted what came", async () => {
    await database({ arquivo: { data: [{ id: "e1" }, { id: "e2" }] } });
    const answer = await callCron();
    expect(answer.status).toBe(200);
    const body = (await answer.json()) as {
      data: { apagadas: number; captacao: { apagadas: number } };
    };
    expect(body.data.apagadas).toBe(2);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("bank refuses to DELETE the file: the line `falhou` ENTER the track", async () => {
    await database({ arquivo: { error: { message: "permission denied for table webhook_events_log" } } });
    await callCron();
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { falhou: true, poda: "webhook_events_log" },
    });
  });

  it("bank refuses to DELETE the file: the round responds 500", async () => {
    await database({ arquivo: { error: { message: "connection reset by peer" } } });
    const answer = await callCron();
    expect(answer.status).toBe(500);
    const body = (await answer.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal_error");
  });

  it("bank refuses to DELETE the file: Sentry is called", async () => {
    await database({ arquivo: { error: { message: "connection reset by peer" } } });
    await callCron();
    await new Promise((r) => setTimeout(r, 0));
    expect(capturou).toHaveBeenCalledTimes(1);
    expect((capturou.mock.calls[0]?.[0] as Error).message).toMatch(/webhook_events_log/);
  });

  it("what step 1 emptied BEFORE the failure comes in the body of the 500", async () => {
    await database({ arquivo: { error: { message: "permission denied" } } });
    rowsFile = [
      { id: "e1", received_at: "2026-01-01T10:00:00.000Z" },
      { id: "e2", received_at: "2026-01-02T10:00:00.000Z" },
    ];
    const answer = await callCron();
    expect(answer.status).toBe(500);
    const body = (await answer.json()) as {
      error: { details: { arquivo_forense: { esvaziadas: number; apagadas: number } } };
    };
    expect(body.error.details.arquivo_forense).toMatchObject({ esvaziadas: 2, apagadas: 0 });
  });

  it("file failure does NOT result in capture along with it — it runs at the same tick", async () => {
    await database({
      arquivo: { error: { message: "permission denied for table webhook_events_log" } },
      captacao: { data: [{ id: "c1" }, { id: "c2" }] },
    });
    const answer = await callCron();
    expect(answer.status).toBe(500);
    const body = (await answer.json()) as {
      error: {
        details: {
          arquivo_forense: { esvaziadas: number };
          captacao: { apagadas: number };
        };
      };
    };
    expect(body.error.details.captacao.apagadas).toBe(2);
  });

  it("the TWO failures in the same round: TWO lines on the trail, each saying which pruning", async () => {
    await database({
      arquivo: { error: { message: "permission denied for table webhook_events_log" } },
      captacao: { error: { message: "permission denied for table webhook_lead_captures" } },
    });
    const answer = await callCron();
    expect(answer.status).toBe(500);
    expect(auditou).toHaveBeenCalledTimes(2);
    const podas = auditou.mock.calls.map((c) => (c[0] as { metadata: { poda: string } }).metadata.poda);
    expect(podas.sort()).toEqual(["webhook_events_log", "webhook_lead_captures"]);
  });
});
