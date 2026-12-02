import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { claimJobs, faltaParaOProximoJob } from "@/lib/agent-engine/queue/queue";

async function queries(): Promise<{ claim: string; relogio: string }> {
  const calls: string[] = [];
  const client = {
    query: async (sql: string) => {
      calls.push(sql);
      return { rows: /count\(\*\)/i.test(sql) ? [{ n: 0 }] : [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = {
    connect: async () => client,
    query: async (sql: string) => {
      calls.push(sql);
      return { rows: [{ falta_ms: null }], rowCount: 1 };
    },
  } as unknown as Pool;
  await claimJobs(pool, { workerId: "worker-de-teste", maxConcurrency: 1 });
  await faltaParaOProximoJob(pool);
  return {
    claim: calls.find((sql) => sql.includes("select distinct on")) ?? "",
    relogio: calls.find((sql) => /as falta_ms/i.test(sql)) ?? "",
  };
}

describe("queue respects hold before watchdog tick (#2327)", () => {
  it("claim considers channel health BEFORE choosing a job per contact", async () => {
    const { claim } = await queries();
    expect(claim).toContain("channel_session_health");
    expect(claim).toContain("health_hold_reason");
    expect(claim).toContain("go_live");
    expect(claim).toContain("followup_turn");
    expect(claim).toMatch(/retidos as\s*\(\s*update job_queue/);
    expect(claim).toContain("select 1 from retidos");
    const candidates = claim.slice(0, claim.indexOf("retidos as ("));
    expect(candidates).toContain("as materialized");
    expect(candidates).toContain("limit $1");
    expect(candidates).toContain("for update of j skip locked");
  });

  it("the claim stores the retention and the clock continues to see jobs that still need it", async () => {
    const { claim, relogio: clock } = await queries();
    expect(claim).toContain("'{held_run_after}'");
    expect(claim).toContain("'held_channel_session_id'");
    expect(claim).toContain("run_after = 'infinity'");
    expect(clock).not.toContain("channel_session_health");
    expect(clock).toContain("least(min(run_after), now() + interval '1 day')");
  });

  it("the claim resolves the conversation by tenant and contact, without payload cast", async () => {
    const { claim } = await queries();
    expect(claim).toContain("c.organization_id = j.organization_id");
    expect(claim).toContain("c.contact_id = j.contact_id");
    expect(claim).toContain("c.id::text = j.payload #>> '{service_boundary,conversation_id}'");
    expect(claim).toContain("s.organization_id = j.organization_id");
    expect(claim).not.toMatch(/payload[^\n]*::uuid/);
  });
});
