import { confirmedRuntime } from "@/tests/helpers/runtime-confirmation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "segredo-de-teste", INTERNAL_CRON_SECRET: "" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const RUN_ID = "33333333-3333-4333-8333-333333333333";

function req(body: unknown, secret = "segredo-de-teste") {
  return new NextRequest("http://localhost/api/v1/system/agent", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    body: JSON.stringify(body),
  });
}

const HEARTBEAT = {
  kind: "heartbeat",
  current_version: "1.0.0",
  current_sha: "abc1234",
  off_release: false,
  latest_version: "1.1.0",
  changelog: "## [1.1.0] — 2026-08-02\n\nnovidade\n",
};

/** Simulated database state, controlled per case. */
let versionRow: Record<string, unknown>;
let runRow: Record<string, unknown> | null;
/** Error to return on every `system_update_runs` read (`maybeSingle`) in this case. */
let runReadError: { message: string } | null;
/** Error to return from a specific table's `update()` in this case. */
let updateErrorByTable: Partial<Record<string, { message: string }>>;
let roundWriteError: { message: string } | null;
let updates: Array<{ table: string } & Record<string, unknown>>;
/** Every row the route INSERTS — today only the automatic rollback one (#2757). */
let inserts: Array<{ table: string } & Record<string, unknown>>;
/** Error to return from this case's INSERT. */
let insertError: { message: string } | null;

function lastUpdate(table: string) {
  return [...updates].reverse().find((u) => u.table === table) ?? null;
}

beforeEach(() => {
  vi.clearAllMocks();

  versionRow = { id: 1, update_requested_at: null, update_requested_by: null };
  runRow = null;
  runReadError = null;
  updateErrorByTable = {};
  roundWriteError = null;
  updates = [];
  inserts = [];
  insertError = null;

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      const maybeSingle = async () => ({
        data: table === "system_version" ? versionRow : runRow,
        error: table === "system_update_runs" ? runReadError : null,
      });
      return {
        select: () => ({
          eq: () => ({
            maybeSingle,
            // Real composition used by the heartbeat's pending-run lookup:
            // select().eq("status","dispatched").order(...).limit(1).maybeSingle().
            order: () => ({ limit: () => ({ maybeSingle }) }),
          }),
        }),
        // The automatic rollback (#2757) is the route's only write that is not an
        // `update`: it CREATES the run row, because nobody requested anything.
        insert: (patch: Record<string, unknown>) => {
          if (!insertError) inserts.push({ table, ...patch });
          return { error: insertError };
        },
        update: (patch: Record<string, unknown>) => {
          const applyPatch = async () => {
            const onlyTheRound =
              "database_lock_contention" in patch ||
              "database_retries" in patch ||
              "database_pass" in patch;
            const error =
              (onlyTheRound ? roundWriteError : null) ?? updateErrorByTable[table] ?? null;
            if (!error) updates.push({ table, ...patch });
            return { error, data: runRow?.status === "dispatched" ? { id: runRow.id } : null };
          };
          const query = {
            eq: () => query,
            select: () => query,
            maybeSingle: applyPatch,
            then: (resolve: (value: Awaited<ReturnType<typeof applyPatch>>) => unknown) =>
              applyPatch().then(resolve),
          };
          return query;
        },
      };
    },
  } as never);
});

describe("POST /api/v1/system/agent", () => {
  it("rejects requests without the secret", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT, "segredo-errado"));
    expect(res.status).toBe(401);
    expect(updates).toEqual([]);
  });

  it("rejects a different-length secret without throwing (timingSafeEqual throws for unequal buffer lengths)", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT, "x"));
    expect(res.status).toBe(401);
    expect(updates).toEqual([]);
  });

  it("heartbeat saves the version, changelog and agent liveness timestamp", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({
      table: "system_version",
      current_version: "1.0.0",
      latest_version: "1.1.0",
    });
    expect(lastUpdate("system_version")?.agent_last_seen_at).toBeTruthy();
  });

  it("heartbeat returns update_requested=false when nobody requested an update", async () => {
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(false);
    expect(body.data.run_id).toBeNull();
  });

  it("heartbeat answers the pending command and returns the run", async () => {
    runRow = {
      id: RUN_ID,
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
      to_version: "v1.1.0",
    };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(true);
    expect(body.data.run_id).toBe(RUN_ID);
  });

  it("heartbeat returns the run TARGET — a rollback does not target the latest release (#2757)", async () => {
    runRow = {
      id: RUN_ID,
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
      to_version: "v1.0.0",
    };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.to_version).toBe("v1.0.0");
  });

  it("a run without to_version (route before #2757) returns an empty target, never the latest release", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(true);
    // Empty is the signal for the agent to fall back to the usual (`--to <last release>`),
    // not an attempt to guess the target from the environment.
    expect(body.data.to_version).toBe("");
  });

  it("a run in 'dispatched' is sufficient as a request — no system_version flag gates it", async () => {
    versionRow = { id: 1, update_requested_at: null, update_requested_by: null };
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(true);
    expect(body.data.run_id).toBe(RUN_ID);
  });

  it("heartbeat saves compare_failed when the host could not compare versions", async () => {
    const { POST } = await import("./route");
    const res = await POST(req({ ...HEARTBEAT, latest_version: "", compare_failed: true }));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ compare_failed: true });
  });

  it("accepts a heartbeat from an OLD agent without compare_failed", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ compare_failed: false });
  });

  it("heartbeat saves has_known_release when the host has never seen a published tag", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      req({ ...HEARTBEAT, off_release: true, latest_version: "", has_known_release: false }),
    );
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ has_known_release: false });
  });

  it("accepts a heartbeat from an OLD agent without has_known_release (preserves 'ahead of published')", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ has_known_release: true });
  });

  it("rejects a changelog above the limit", async () => {
    const { POST } = await import("./route");
    const res = await POST(req({ ...HEARTBEAT, changelog: "x".repeat(70_000) }));
    expect(res.status).toBe(422);
  });

  it("heartbeat returns 500 when the pending-run lookup fails (never 'nobody requested an update')", async () => {
    runReadError = { message: "PGRST116: mais de uma linha" };
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(500);
  });

  it("run_progress saves the step without closing the run", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(req({ kind: "run_progress", run_id: RUN_ID, step: "database" }));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_update_runs")).toMatchObject({
      table: "system_update_runs",
      last_step: "database",
    });
    expect(lastUpdate("system_update_runs")?.status).toBeUndefined();
  });

  it("run_progress returns 500 when the update fails", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    updateErrorByTable.system_update_runs = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(req({ kind: "run_progress", run_id: RUN_ID, step: "database" }));
    expect(res.status).toBe(500);
  });

  it("run_result closes the run and audits the outcome without touching system_version", async () => {
    const { audit } = await import("@/lib/audit");
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({ kind: "run_result", run_id: RUN_ID, status: "success", log_tail: "ok" }),
    );
    expect(res.status).toBe(200);
    expect(lastUpdate("system_update_runs")).toMatchObject({
      table: "system_update_runs",
      status: "success",
    });
    expect(lastUpdate("system_update_runs")?.finished_at).toBeTruthy();
    // Closing the run IS the end of the request: there is no second state to clean up.
    expect(lastUpdate("system_version")).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "system.update_finished", resourceId: RUN_ID }),
    );
  });

  it("⭐ the kit's database round reaches all three columns (FLAT body, route field names)", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({
        kind: "run_result",
        run_id: RUN_ID,
        status: "success",
        log_tail: "ok",
        database_lock_contention: true,
        database_retries: 2,
        database_pass: 3,
      }),
    );

    expect(res.status).toBe(200);
    const writes = updates.filter((u) => u.table === "system_update_runs");
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({
      database_lock_contention: true,
      database_retries: 2,
      database_pass: 3,
    });
    expect(writes[1]).toMatchObject({ status: "success" });
  });

  it("a run column rejected by the database does NOT prevent the outcome: the run still closes", async () => {
    roundWriteError = { message: "column system_update_runs.database_pass does not exist" };
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({
        kind: "run_result",
        run_id: RUN_ID,
        status: "success",
        log_tail: "ok",
        database_lock_contention: true,
        database_retries: 2,
        database_pass: 3,
      }),
    );

    expect(res.status).toBe(200);
    const writes = updates.filter((u) => u.table === "system_update_runs");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ status: "success" });
    expect(writes[0]?.finished_at).toBeTruthy();
  });

  it("a failed run read returns 500, never 404", async () => {
    // A read error is not "that run does not exist": as a 404, the agent
    // would give up reporting an outcome that really happened.
    runReadError = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(
      req({ kind: "run_result", run_id: RUN_ID, status: "success", log_tail: "ok" }),
    );
    expect(res.status).toBe(500);
    expect(updates).toEqual([]);
  });

  it("run_progress returns 500 when reading the run fails, never 404", async () => {
    runReadError = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(req({ kind: "run_progress", run_id: RUN_ID, step: "database" }));
    expect(res.status).toBe(500);
    expect(updates).toEqual([]);
  });

  it("run_result returns 500 when finalizing the run fails, without clearing the request or auditing", async () => {
    const { audit } = await import("@/lib/audit");
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    updateErrorByTable.system_update_runs = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(
      req({ kind: "run_result", run_id: RUN_ID, status: "success", log_tail: "ok" }),
    );
    expect(res.status).toBe(500);
    // The worst case becomes "pending request with the run still dispatched" (detectable and
    // self-healing on the next heartbeat) — never an invisible orphaned run.
    expect(lastUpdate("system_version")).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it("rejects rewriting a run that has already finished", async () => {
    runRow = { id: RUN_ID, status: "success", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({ kind: "run_result", run_id: RUN_ID, status: "failed", log_tail: "" }),
    );
    expect(res.status).toBe(409);
    expect(updates).toEqual([]);
  });

  it("rejects a body with an unknown kind", async () => {
    const { POST } = await import("./route");
    expect((await POST(req({ kind: "sei-la" }))).status).toBe(422);
  });
});

describe("POST /api/v1/system/agent — automatic rollback (#2757)", () => {
  /** The agent's message: the outcome goes in the `ok` FIELD, measured by `update.sh`. */
  const VOLTA = {
    kind: "rollback",
    returned_to: "1.4.2",
    failed_version: "1.5.0",
    ok: true,
    reason: "o site não respondeu em 2 healthchecks seguidos logo depois da atualização",
  };

  it("⭐ records rollback as a closed run: target, origin, time and reason", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(VOLTA));

    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      table: "system_update_runs",
      status: "failed_rolled_back",
      // `from_version` = where the system IS (the rollback); `to_version` = the one that failed.
      from_version: "1.4.2",
      to_version: "1.5.0",
      log_tail: VOLTA.reason,
      // The "nobody requested it" marker: without it the UI would say "I rolled back", not "it rolled back on its own".
      requested_by: null,
    });
    const rollbackRow = inserts[0];
    if (!rollbackRow) throw new Error("a rota não gravou a linha do run da volta automática");
    expect(rollbackRow.finished_at).toBeTruthy();
    expect(rollbackRow.dispatched_at).toEqual(rollbackRow.finished_at);
    // Do not close someone else's run or dirty the version state.
    expect(updates).toEqual([]);
  });

  it("audits rollback as update completion, marking it as automatic", async () => {
    const { audit } = await import("@/lib/audit");
    const { POST } = await import("./route");
    await POST(req(VOLTA));

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "system.update_finished",
        metadata: expect.objectContaining({
          volta_automatica: true,
          de: "1.5.0",
          para: "1.4.2",
        }),
      }),
    );
  });

  it("⭐ an unfinished rollback (ok:false) closes as `failed` — and the audit records the same outcome", async () => {
    const { audit } = await import("@/lib/audit");
    const { POST } = await import("./route");
    const res = await POST(
      req({ ...VOLTA, ok: false, reason: `${VOLTA.reason} (a volta terminou com código 7)` }),
    );

    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      status: "failed",
      // Both versions keep naming the SAME fact: where we tried to leave
      // from and where the rollback went.
      from_version: "1.4.2",
      to_version: "1.5.0",
      requested_by: null,
    });
    expect(inserts[0]?.status).not.toBe("failed_rolled_back");
    // The audit must not tell the old story while the run row tells
    // the new one.
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ status: "failed", volta_automatica: true }),
      }),
    );
  });

  it("rollback from an agent PREDATING this contract (without `ok`) closes as `failed`: the UI requires proof of completion", async () => {
    const oldMessage = {
      kind: "rollback",
      returned_to: "1.4.2",
      failed_version: "1.5.0",
      reason: "o site não respondeu em 2 healthchecks seguidos logo depois da atualização",
    };
    const { POST } = await import("./route");
    const res = await POST(req(oldMessage));

    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ status: "failed" });
  });

  it("rejects rollback without the origin version (the notice would say 'rolled back to undefined')", async () => {
    const { POST } = await import("./route");
    const res = await POST(req({ ...VOLTA, returned_to: "" }));
    expect(res.status).toBe(422);
    expect(inserts).toEqual([]);
  });

  it("returns 500 when the database rejects the row, informing the agent (no optimistic 200)", async () => {
    insertError = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(req(VOLTA));
    expect(res.status).toBe(500);
  });
});

describe("runtime confirmation on the authenticated heartbeat", () => {
  it("persists bounded observations and clears evidence on an old heartbeat", async () => {
    const { POST } = await import("./route");
    const snapshot = confirmedRuntime();
    expect((await POST(req({ ...HEARTBEAT, runtime_confirmation: snapshot }))).status).toBe(200);
    expect(lastUpdate("system_version")?.runtime_confirmation).toEqual({
      ...snapshot,
      supports_forced_update: false,
    });
    expect((await POST(req(HEARTBEAT))).status).toBe(200);
    expect(lastUpdate("system_version")?.runtime_confirmation).toBeNull();
  });
  it("does not store malformed observations or accept them without the host secret", async () => {
    const { POST } = await import("./route");
    expect((await POST(req({ ...HEARTBEAT, runtime_confirmation: { schema: 1 } }))).status).toBe(
      422,
    );
    expect(
      (await POST(req({ ...HEARTBEAT, runtime_confirmation: confirmedRuntime() }, "wrong"))).status,
    ).toBe(401);
    expect(updates).toEqual([]);
  });
});

describe("force capability limited to the running agent code", () => {
  it("returns the boolean intent persisted in the run", async () => {
    runRow = { id: RUN_ID, status: "dispatched", to_version: "v1.0.0", force_requested: true };
    const { POST } = await import("./route");
    const body = await (
      await POST(
        req({
          ...HEARTBEAT,
          supports_forced_update: true,
          runtime_confirmation: confirmedRuntime(),
        }),
      )
    ).json();
    expect(body.data.force_requested).toBe(true);
  });

  it("a legacy request without the boolean retains false", async () => {
    runRow = { id: RUN_ID, status: "dispatched", to_version: "v1.0.0" };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.force_requested).toBe(false);
  });

  it("the new helper does not grant a capability to an old agent that does not advertise it", async () => {
    const { confirmedRuntime } = await import("@/tests/helpers/runtime-confirmation");
    const { POST } = await import("./route");
    const response = await POST(
      req({
        ...HEARTBEAT,
        runtime_confirmation: { ...confirmedRuntime(), supports_forced_update: true },
      }),
    );
    expect(response.status).toBe(200);
    expect(lastUpdate("system_version")?.runtime_confirmation).toMatchObject({
      supports_forced_update: false,
    });
  });

  it("the agent's explicit capability announcement reaches the persisted observation", async () => {
    const { confirmedRuntime } = await import("@/tests/helpers/runtime-confirmation");
    const { POST } = await import("./route");
    const response = await POST(
      req({ ...HEARTBEAT, supports_forced_update: true, runtime_confirmation: confirmedRuntime() }),
    );
    expect(response.status).toBe(200);
    expect(lastUpdate("system_version")?.runtime_confirmation).toMatchObject({
      supports_forced_update: true,
    });
  });
});

it("does not deliver an already queued force request to an agent that lost the capability", async () => {
  runRow = { id: RUN_ID, status: "dispatched", to_version: "v1.0.0", force_requested: true };
  const { POST } = await import("./route");
  const response = await POST(req(HEARTBEAT));
  expect(response.status).toBe(200);
  expect((await response.json()).data.update_requested).toBe(false);
  expect(lastUpdate("system_update_runs")).toMatchObject({ status: "failed" });
});
