import { describe, it, expect, beforeAll } from "vitest";

import { GOV_ORG, seedGov, sql, lastLine } from "./gov-helpers";

const DISPATCH_EVENT_TYPE = "ai_agent.dispatch_requested";

function emitPending(): string {
  const out = sql(
    `select public.emit_event('${DISPATCH_EVENT_TYPE}', 'test', null, '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}');`,
  );
  return lastLine(out);
}

function statusOf(id: string): string {
  return sql(`select status from public.event_log where id = '${id}';`);
}


function updateStatus(id: string, status: string): string | null {
  try {
    sql(`update public.event_log set status = '${status}' where id = '${id}';`);
    return null;
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? String(err);
  }
}

describe("agent-dispatcher — event_log status respects event_log_status_check (G6-05/INB-13)", () => {
  beforeAll(() => {
    seedGov();
  });

  it("bug proof: OLD values ('processed', 'failed') violate the constraint", () => {
    for (const bad of ["processed", "failed"]) {
      const id = emitPending();
      const err = updateStatus(id, bad);
      expect(err).not.toBeNull();
      expect(err).toContain("event_log_status_check");

      expect(statusOf(id)).toBe("pending");
    }
  });

  it("proof of fix: cycle pending→processing→done (success) passes without violation", () => {
    const id = emitPending();
    expect(statusOf(id)).toBe("pending");
    expect(updateStatus(id, "processing")).toBeNull();
    expect(statusOf(id)).toBe("processing");
    expect(updateStatus(id, "done")).toBeNull();
    expect(statusOf(id)).toBe("done");
  });

  it("proof of fix: cycle pending→processing→dead (terminal failure) passes without violation", () => {
    const id = emitPending();
    expect(updateStatus(id, "processing")).toBeNull();
    expect(updateStatus(id, "dead")).toBeNull();
    expect(statusOf(id)).toBe("dead");
  });
});
