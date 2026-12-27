import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { WARMUP_SKIPPED } from "@/lib/ai/pacing-knobs";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";


interface Write {
  tabela: string;
  op: string;
  payload?: unknown;
}
const writes: Write[] = [];

const row: Record<string, unknown> = {
  id: "sess-1",
  organization_id: "org-1",
  status: "STARTING",
  warmup_started_at: null,
  warmup_completed_at: null,
  display_name: "Sales",
  phone_number: null,
};

let knobs: Record<string, unknown> | null = null;
let errorOfKnobs: { message: string } | null = null;

const DAY = 86_400_000;
const daysBehind = (n: number) => new Date(Date.now() - n * DAY).toISOString();


function derivarFlagGenerated(): void {
  row.is_warmup_complete = row.warmup_completed_at !== null;
}

function restart(): void {
  writes.length = 0;
  row.status = "STARTING";
  row.warmup_started_at = null;
  row.warmup_completed_at = null;
  row.display_name = "Sales";
  row.phone_number = null;
  knobs = null;
  errorOfKnobs = null;
  derivarFlagGenerated();
}

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  writes.push({ tabela: table, op, payload });
  if (table === "channel_sessions" && op === "update" && payload && typeof payload === "object") {
    Object.assign(row, payload);
    derivarFlagGenerated();
  }
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(target, prop) {
        if (prop === "maybeSingle" && table === "channel_knobs")
          return async () => ({ data: errorOfKnobs ? null : knobs, error: errorOfKnobs });
        if (prop === "maybeSingle")
          return async () => ({ data: { ...row, escalated_status: null }, error: null });
        if (prop === "then")
          return (ok: (v: unknown) => unknown) => ok({ data: null, error: null });
        return () => proxy;
      },
    },
  );
  return proxy;
}

const admin = {
  from: (table: string) => ({
    select: () => chain(table, "select"),
    update: (payload: unknown) => chain(table, "update", payload),
    insert: (payload: unknown) => chain(table, "insert", payload),
    upsert: (payload: unknown) => chain(table, "upsert", payload),
  }),
  rpc: async () => ({ data: null, error: null }),
} as never;


function sessionOfRoute(): never {
  return { ...row } as never;
}

function envelope(status: string): WahaEnvelope {
  return { event: "session.status", session: "default", payload: { status } };
}

async function despacha(status: string): Promise<void> {
  await dispatchWahaEvent(admin, sessionOfRoute(), envelope(status), `req-${status}`);
}

describe("o escritor de warmup_started_at (#2432)", () => {
  it("the first WORKING records the start of the warm-up", async () => {
    restart();
    await despacha("WORKING");

    expect(
      row.warmup_started_at,
      "warmup_started_at continua null: a spec 03 manda gravar na primeira transição " +
        "para WORKING e nenhum código de produção grava esta coluna",
    ).toEqual(expect.any(String));
    expect(
      writes.some((e) => e.tabela === "channel_sessions" && e.op === "update"),
      "o UPDATE de channel_sessions nem saiu",
    ).toBe(true);
  });

  it("no other status records the start — it is the FIRST transition to WORKING", async () => {
    restart();
    for (const status of ["STARTING", "SCAN_QR_CODE", "STOPPED", "FAILED"]) {
      await despacha(status);
    }

    expect(
      row.warmup_started_at,
      "grava o início do aquecimento num status que não é WORKING",
    ).toBeNull();
    expect(
      row.is_warmup_complete,
      "conclui um aquecimento que não começou",
    ).toBe(false);
  });

  it("number of a day: reconnection does NOT complete warm-up", async () => {
    restart();
    knobs = { number_activated_at: daysBehind(1), warmup_daily_caps: null };

    await despacha("WORKING");
    await despacha("WORKING");

    expect(
      row.warmup_completed_at,
      "a segunda WORKING concluiu o aquecimento de um número de um dia — é a " +
        "conclusão por 'próxima WORKING' que a #2432 trocou pela régua do ritmo",
    ).toBeNull();
    expect(row.is_warmup_complete).toBe(false);
  });

  it("without saved knobs the number counts as new — reconnection does not complete", async () => {
    restart();
    await despacha("WORKING");
    await despacha("WORKING");

    expect(row.warmup_completed_at, "concluiu sem idade declarada (idade 0)").toBeNull();
  });

  it("number with declared age beyond the last step gets heated", async () => {
    restart();
    knobs = { number_activated_at: daysBehind(40), warmup_daily_caps: null };
    await despacha("WORKING");

    expect(row.warmup_started_at, "o início não foi gravado").toEqual(expect.any(String));
    expect(
      row.is_warmup_complete,
      "o controle de ritmo já não põe teto neste número, e a marca diz que não aquecido",
    ).toBe(true);
  });

  it("'skip heating' on stays warm since day 0", async () => {
    restart();
    knobs = { number_activated_at: daysBehind(0), warmup_daily_caps: WARMUP_SKIPPED };
    await despacha("WORKING");

    expect(row.is_warmup_complete, "o dono pulou o aquecimento e a marca ignorou").toBe(true);
  });

  it("failure to read knobs does not complete — error goes to the safe side", async () => {
    restart();
    knobs = { number_activated_at: daysBehind(40), warmup_daily_caps: null };
    errorOfKnobs = { message: "boom" };
    await despacha("WORKING");

    expect(row.warmup_started_at, "a falha nos knobs levou junto o início").toEqual(
      expect.any(String),
    );
    expect(row.is_warmup_complete, "concluiu sem conseguir ler a régua").toBe(false);
  });

  it("no one assigns the generated column — assign aborts the ENTIRE UPDATE", async () => {
    restart();
    knobs = { number_activated_at: daysBehind(40), warmup_daily_caps: null };
    await despacha("WORKING");
    expect(row.is_warmup_complete, "o caminho de conclusão nem executou").toBe(true);

    const atribuemGenerated = writes.filter(
      (e) =>
        e.tabela === "channel_sessions" &&
        e.op === "update" &&
        typeof e.payload === "object" &&
        e.payload !== null &&
        "is_warmup_complete" in e.payload,
    );

    expect(
      atribuemGenerated,
      "atribuir is_warmup_complete aborta o UPDATE inteiro — inclusive o status, que " +
        "nada tem a ver com o aquecimento, e o espelho do canal congela sem erro visível",
    ).toHaveLength(0);
  });
});
