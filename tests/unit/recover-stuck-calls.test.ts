import { describe, expect, it } from "vitest";

import {
  RINGING_STATUSES,
  STUCK_CALL_AFTER_MS,
  recoverStuckCalls,
} from "@/app/api/v1/cron/recover-stuck-calls/route";

interface Call {
  op: string;
  tabela: string;
  filtros: Record<string, unknown>;
  valores?: Record<string, unknown>;
}

function clientDouble(presas: { id: string; organization_id: string }[], updated?: { id: string }[]) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | undefined;
      let op = "select";
      const chain = {
        select: () => chain,
        update(v: Record<string, unknown>) {
          op = "update";
          values = v;
          return chain;
        },
        eq(col: string, val: unknown) {
          filters[`eq:${col}`] = val;
          return chain;
        },
        in(col: string, val: unknown) {
          filters[`in:${col}`] = val;
          return chain;
        },
        lt(col: string, val: unknown) {
          filters[`lt:${col}`] = val;
          return chain;
        },
        limit: () => chain,
        then(resolve: (r: unknown) => void) {
          calls.push({ op, tabela: table, filtros: filters, valores: values });
          if (op === "select") return resolve({ data: presas, error: null });
          const ids = (filters["in:id"] as string[]) ?? [];
          return resolve({ data: updated ?? ids.map((id) => ({ id })), error: null });
        },
      };
      return chain;
    },
  };
  return { client: client as never, chamadas: calls };
}

const NOW = new Date("2026-11-04T12:00:00.000Z");
const ORG = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";

describe("recover-stuck-calls", () => {
  it("only searches ringtones older than the deadline, by created_at", async () => {
    const { client, chamadas: calls } = clientDouble([]);
    const r = await recoverStuckCalls(client, NOW, "req");

    expect(r).toEqual({ scanned: 0, ended: 0, organizations: 0 });
    expect(calls).toHaveLength(1);
    const [search] = calls;
    expect(search!.tabela).toBe("voice_calls");
    expect(search!.filtros["in:status"]).toEqual(["starting", "ringing"]);
    expect(search!.filtros["lt:created_at"]).toBe(new Date(NOW.getTime() - STUCK_CALL_AFTER_MS).toISOString());
  });

  it("does not consider `connected` prey: long call has no deadline", () => {
    expect(RINGING_STATUSES).not.toContain("connected");
    expect(RINGING_STATUSES).not.toContain("ended");
  });

  it("ends as a timeout, per organization, repeating the status filter in the UPDATE", async () => {
    const { client, chamadas: calls } = clientDouble([
      { id: "c1", organization_id: ORG },
      { id: "c2", organization_id: ORG },
      { id: "c3", organization_id: ORG_B },
    ]);
    const r = await recoverStuckCalls(client, NOW, "req");

    expect(r).toEqual({ scanned: 3, ended: 3, organizations: 2 });
    const updates = calls.filter((c) => c.op === "update");
    expect(updates).toHaveLength(2);
    for (const u of updates) {
      expect(u.tabela).toBe("voice_calls");
      expect(u.valores).toEqual({ status: "ended", end_reason: "timeout", ended_at: NOW.toISOString() });
      expect(u.filtros["in:status"]).toEqual(["starting", "ringing"]);
    }
    expect(updates.map((u) => [u.filtros["eq:organization_id"], u.filtros["in:id"]])).toEqual([
      [ORG, ["c1", "c2"]],
      [ORG_B, ["c3"]],
    ]);
  });

  it("the call that the race took (answered in the middle) does not count as closed", async () => {
    const { client } = clientDouble([{ id: "c1", organization_id: ORG }], []);
    const r = await recoverStuckCalls(client, NOW, "req");
    expect(r).toEqual({ scanned: 1, ended: 0, organizations: 0 });
  });
});
