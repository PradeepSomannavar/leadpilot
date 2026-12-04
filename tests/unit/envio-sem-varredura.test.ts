import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  pgSendLedger,
  sendWithLedger,
  supabaseSendLedger,
} from "@/lib/agent-engine/edge/crm/send-ledger";
import { countPriorAcceptedSends } from "@/lib/agent-engine/guardrails/disclosure/template";
import { profundidadeDaFilaViva } from "@/lib/agent-engine/obs/metrics";
import { loadPacingState } from "@/lib/agent-engine/pacing/store";
import type { Queryable } from "@/lib/agent-engine/queue/queue";

type Store = Parameters<typeof sendWithLedger>[0];
const intent = { tenantId: "org", leadId: "contact", jobId: "job", seq: 1, body: "Oi" };

function store(prior: "nenhum" | "requested" | "accepted" | "vetoed" | "failed"): Store {
  return {
    create: vi.fn(async () => {
      if (prior === "nenhum") return "ledger-novo";
      throw { code: "23505" };
    }),
    find: vi.fn(async () =>
      prior === "nenhum"
        ? null
        : { id: "ledger-original", status: prior, crm_message_id: prior === "accepted" ? "m" : null },
    ),
    rotate: vi.fn(async () => "ledger-rodado"),
    message: vi.fn(async () => null),
    update: vi.fn(async () => {}),
    setMediaPath: vi.fn(async () => "unused-in-this-test"),
  };
}

function fakeDb(responses: Array<Record<string, unknown>[]>): Queryable & { sqls: string[]; params: unknown[][] } {
  const sqls: string[] = [];
  const params: unknown[][] = [];
  return {
    sqls,
    params,
    query: vi.fn(async (sql: string, p?: unknown[]) => {
      sqls.push(sql);
      params.push(p ?? []);
      return { rows: responses.shift() ?? [], rowCount: 0 };
    }) as unknown as Queryable["query"],
  };
}

describe("sendWithLedger only looks for the message in replay", () => {
  it("new key (create ok) does not query messages and sends with id = key", async () => {
    const db = store("nenhum");
    const send = vi.fn(async (k: string, id: string) => ({ id, status: "sent" }));
    expect((await sendWithLedger(db, intent, send)).kind).toBe("sent");
    expect(db.message).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith("ledger-novo", "ledger-novo");
  });

  it("rotate (previous failure) generates new key and also does not consult messages", async () => {
    const db = store("failed");
    const send = vi.fn(async (k: string, id: string) => ({ id, status: "sent" }));
    expect((await sendWithLedger(db, intent, send)).kind).toBe("sent");
    expect(db.message).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith("ledger-rodado", "ledger-rodado");
  });

  it("23505 in requested query messages for the old key (the replay that reconciles)", async () => {
    const db = store("requested");
    const send = vi.fn(async (k: string, id: string) => ({ id, status: "sent" }));
    await sendWithLedger(db, intent, send);
    expect(db.message).toHaveBeenCalledWith("org", "ledger-original");
  });

  it("already_sent and vetoed continue without transport and without consultation", async () => {
    for (const [prior, kind] of [["accepted", "already_sent"], ["vetoed", "blocked"]] as const) {
      const db = store(prior);
      const send = vi.fn();
      expect((await sendWithLedger(db, intent, send)).kind).toBe(kind);
      expect(send).not.toHaveBeenCalled();
      expect(db.message).not.toHaveBeenCalled();
    }
  });
});

describe("store.message searches for the PK and only ends up in the metadata if the PK doesn't find it", () => {
  it("pg: found via PK → just one query, without metadata", async () => {
    const db = fakeDb([[{ id: "k", status: "sent" }]]);
    expect(await pgSendLedger(db).message("org", "k")).toEqual({ id: "k", status: "sent" });
    expect(db.sqls).toHaveLength(1);
    expect(db.sqls[0]).toMatch(/\bid=\$2/);
    expect(db.sqls[0]).not.toContain("metadata");
    expect(db.params[0]).toEqual(["org", "k"]);
  });

  it("pg: empty PK → reservation by metadata (line before convention)", async () => {
    const db = fakeDb([[], [{ id: "antiga", status: "queued" }]]);
    expect(await pgSendLedger(db).message("org", "k")).toEqual({ id: "antiga", status: "queued" });
    expect(db.sqls[1]).toContain("metadata->>'idempotency_key'");
  });

  it("supabase: found by PK → does not query metadata", async () => {
    const filters: Array<Array<[string, unknown]>> = [];
    const responses = [{ data: { id: "k", status: "sent" }, error: null }];
    const from = vi.fn(() => {
      const eqs: Array<[string, unknown]> = [];
      filters.push(eqs);
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (eqs.push([c, v]), q),
        limit: () => q,
        maybeSingle: async () => responses.shift() ?? { data: null, error: null },
      };
      return q;
    });
    const sb = { from } as unknown as SupabaseClient;
    expect(await supabaseSendLedger(sb).message("org", "k")).toEqual({ id: "k", status: "sent" });
    expect(filters).toEqual([[["organization_id", "org"], ["id", "k"]]]);
  });
});

describe("pacing: without scanning number history", () => {
  it("two subselects by index, same lastSentAt/sentToday", async () => {
    const last = new Date("2026-10-02T13:00:00Z");
    const db = fakeDb([[{ last_sent_at: last, sent_today: "3" }]]);
    const state = await loadPacingState(db, "org", "sess", {
      now: new Date("2026-10-02T15:00:00Z"),
      timezone: "America/Sao_Paulo",
      numberActivatedAt: null,
    });
    expect(state).toEqual({ lastSentAt: last, sentToday: 3, numberActivatedAt: null });
    const sql = (db.sqls[0] ?? "").replace(/\s+/g, " ");
    expect(sql).not.toMatch(/filter|max\(/i);
    expect(sql).toContain("order by sent_at desc limit 1");

    expect(sql).toMatch(/and sent_at >= \$3 and not resposta\) as sent_today/);

    expect(db.params[0]).toEqual(["org", "sess", new Date("2026-10-02T03:00:00Z")]);
  });

  it("number without sending none remains lastSentAt null and sentToday 0", async () => {
    const db = fakeDb([[{ last_sent_at: null, sent_today: "0" }]]);
    const state = await loadPacingState(db, "org", "sess", {
      now: new Date(),
      timezone: "America/Sao_Paulo",
      numberActivatedAt: null,
    });
    expect(state).toMatchObject({ lastSentAt: null, sentToday: 0 });
  });
});

describe("disclosure: first outbound asks if it exists, it doesn’t count", () => {
  it("exists instead of count; 0 only when there is no acceptance", async () => {
    const withValue = fakeDb([[{ existe: true }]]);
    expect(await countPriorAcceptedSends(withValue, "org", "contact")).toBe(1);
    expect(withValue.sqls[0]).toMatch(/select exists\(/);
    expect(withValue.sqls[0]).not.toMatch(/count\(/);
    expect(withValue.params[0]).toEqual(["org", "contact"]);
    const without = fakeDb([[{ existe: false }]]);
    expect(await countPriorAcceptedSends(without, "org", "contact")).toBe(0);
  });
});

describe("/healthz: only the live queue, based on partial indexes", () => {
  it("two counts per status, no group by", async () => {
    const db = fakeDb([[{ pending: 4, running: 1 }]]);
    expect(await profundidadeDaFilaViva(db)).toEqual({ pending: 4, running: 1 });
    expect(db.sqls[0]).not.toMatch(/group by/i);
    expect(db.sqls[0]).toContain("where status = 'pending'");
    expect(db.sqls[0]).toContain("where status = 'running'");
  });

  it("the worker handler uses the function, not the old group by", () => {

    const main = readFileSync(join(process.cwd(), "workers", "agent-worker", "healthz.ts"), "utf8");
    expect(main).toContain("await profundidadeDaFilaViva(pool)");
    const start = main.indexOf("const uptime_s");


    const healthz = main.slice(start, main.indexOf("respond(res, 503", start));
    expect(healthz).toContain("profundidadeDaFilaViva(pool)");
    expect(healthz).not.toMatch(/group by/i);
  });

  it("the indices that the queries depend on exist in the baseline", () => {
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    expect(baseline).toMatch(/idx_job_queue_claim on job_queue \(status, run_after\) where status = 'pending'/);
    expect(baseline).toMatch(/idx_job_queue_running\s+on job_queue \(status\) where status = 'running'/);
    expect(baseline).toMatch(
      /idx_pacing_ledger_session\s+on pacing_ledger \(organization_id, channel_session_id, sent_at desc\)/,
    );
  });
});
