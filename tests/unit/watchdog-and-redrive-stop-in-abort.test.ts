// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";

import type { Logger } from "@/lib/agent-engine/obs/logger";
import { redriveQueued, runSessionWatchdogLoop } from "@/lib/agent-engine/edge/crm/session-reconciler";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

const CFG = {
  wahaBaseUrl: "http://127.0.0.1:9",
  wahaApiKey: "***",
  intervalMs: 60_000,
  redriveMinAgeMs: 0,
  redriveBatchSize: 10,
  redriveSpacingMs: 0,
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function poolEmpty(): pg.Pool {
  return { query: vi.fn(async () => ({ rows: [] })) } as unknown as pg.Pool;
}

interface Msg {
  id: string;
  organization_id: string;
  conversation_id: string;
  body: string;
  sent_via: string;
  waha_session_name: string;
  wa_identity: string | null;
  wa_lid: string | null;
  phone_number: string | null;
  is_group: boolean;
  group_chat_id: string | null;
}

function msg(id: string): Msg {
  return {
    id,
    organization_id: "org-1",
    conversation_id: "conversa-1",
    body: "Resposta em voo",
    sent_via: "ai",
    waha_session_name: "default",
    wa_identity: "phone:+5531999990000",
    wa_lid: null,
    phone_number: "+5531999990000",
    is_group: false,
    group_chat_id: null,
  };
}


function databaseWithQueue(queue: Msg[], toReadEligibility: () => void = () => undefined) {
  const queries: string[] = [];
  const query = vi.fn(async (sql: string) => {
    queries.push(sql);
    if (/count\(\*\)/i.test(sql)) return { rows: [{ n: "0" }] };
    if (/select\s+m\.id/i.test(sql)) return { rows: queue.map((l) => ({ ...l })) };
    if (/select\s+s\.metadata/i.test(sql)) {
      toReadEligibility();
      return { rows: [{ metadata: {}, phone_number: "+5531999990000", operante: true }] };
    }
    return { rows: [] };
  });
  return { query, consultas: queries };
}

describe("watchdog: abort DURING tick (#2823)", () => {
  it("ends the loop immediately — without inheriting the 60 s interval or leaving a timer hanging", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      controller.abort();
      return new Response("[]", { status: 200 });
    });

    let came = false;
    const loop = runSessionWatchdogLoop(poolEmpty(), CFG, log, controller.signal).then(() => {
      came = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();

    expect(came, "o laço entrou na espera com o signal já abortado — o shutdown herda o intervalo").toBe(true);
    expect(vi.getTimerCount(), "timer da espera que o abort não cancelou").toBe(0);

    controller.abort();
    await loop;
  });
});

describe("watchdog: wait does not leave dead listener (#2823)", () => {
  it("removes the abort listener every turn — without accumulating one per tick on the same signal", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, "addEventListener");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]", { status: 200 }));

    const loop = runSessionWatchdogLoop(poolEmpty(), CFG, log, controller.signal);

    await vi.advanceTimersByTimeAsync(CFG.intervalMs * 2 + 1);
    expect(add.mock.calls.length).toBeGreaterThanOrEqual(3);

    controller.abort();
    await loop;

    expect(
      remove.mock.calls.length,
      "ouvinte de abort abandonado no signal a cada tick — vazamento que só aparece como memória",
    ).toBe(add.mock.calls.length);
  });
});

describe("redrive: for between items, does not cancel in-flight shipping (#2823)", () => {
  it("abort DURING eligibility wait: no send is born after signal", async () => {
    const controller = new AbortController();
    const send = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: { id: "3EB0ABCDEF" } }), { status: 200 }),
    );
    const { query } = databaseWithQueue([msg("m-1"), msg("m-2")], () => controller.abort());

    const reenviadas = await redriveQueued(
      { query } as unknown as pg.Pool,
      CFG,
      log,
      controller.signal,
    );

    expect(send, "o sinal chegou antes de qualquer POST — o lote não podia continuar").not.toHaveBeenCalled();
    expect(reenviadas).toBe(0);
  });

  it("abort with in-flight shipping: POST and receipt are unique and no second item comes out", async () => {
    const controller = new AbortController();
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      controller.abort();
      return new Response(JSON.stringify({ id: { id: "3EB0ABCDEF" } }), { status: 200 });
    });
    const { query, consultas: queries } = databaseWithQueue([msg("m-1"), msg("m-2")]);

    const reenviadas = await redriveQueued(
      { query } as unknown as pg.Pool,
      CFG,
      log,
      controller.signal,
    );

    expect(reenviadas, "o lote continuou depois do abort e mandou o item seguinte").toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      queries.filter((sql) => sql.includes("set status = 'sent'")),
      "o recibo do envio que já saiu tem de ser gravado — uma vez só",
    ).toHaveLength(1);
  });
});
