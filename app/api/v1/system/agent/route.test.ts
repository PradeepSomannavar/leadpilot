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
              "disputa_de_banco" in patch ||
              "retentativas_do_banco" in patch ||
              "passada_do_banco" in patch;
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
  it("recusa sem o segredo", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT, "segredo-errado"));
    expect(res.status).toBe(401);
    expect(updates).toEqual([]);
  });

  it("recusa segredo de tamanho diferente sem lançar (timingSafeEqual explode com buffers de tamanho distinto)", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT, "x"));
    expect(res.status).toBe(401);
    expect(updates).toEqual([]);
  });

  it("heartbeat grava versão, changelog e o carimbo de vida do agente", async () => {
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

  it("heartbeat responde update_requested=false quando ninguém pediu", async () => {
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(false);
    expect(body.data.run_id).toBeNull();
  });

  it("heartbeat responde a ordem pendente e devolve o run", async () => {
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

  it("o heartbeat entrega o ALVO do run — um 'voltar' não é a última release (#2757)", async () => {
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

  it("run sem to_version (rota anterior a #2757) devolve alvo vazio, nunca a última release", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(true);
    // Empty is the signal for the agent to fall back to the usual (`--to <last release>`),
    // not an attempt to guess the target from the environment.
    expect(body.data.to_version).toBe("");
  });

  it("o run em 'dispatched' basta como pedido — nenhum flag em system_version porteia", async () => {
    versionRow = { id: 1, update_requested_at: null, update_requested_by: null };
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.update_requested).toBe(true);
    expect(body.data.run_id).toBe(RUN_ID);
  });

  it("heartbeat grava compare_failed quando o host não conseguiu comparar", async () => {
    const { POST } = await import("./route");
    const res = await POST(req({ ...HEARTBEAT, latest_version: "", compare_failed: true }));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ compare_failed: true });
  });

  it("aceita heartbeat de agente ANTIGO, sem o campo compare_failed", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ compare_failed: false });
  });

  it("heartbeat grava has_known_release quando o host nunca viu tag publicada", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      req({ ...HEARTBEAT, off_release: true, latest_version: "", has_known_release: false }),
    );
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ has_known_release: false });
  });

  it("aceita heartbeat de agente ANTIGO, sem o campo has_known_release (preserva 'à frente da publicada')", async () => {
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_version")).toMatchObject({ has_known_release: true });
  });

  it("recusa changelog acima do teto", async () => {
    const { POST } = await import("./route");
    const res = await POST(req({ ...HEARTBEAT, changelog: "x".repeat(70_000) }));
    expect(res.status).toBe(422);
  });

  it("heartbeat quando o lookup do run pendente falha no banco → 500 (nunca 'ninguém pediu')", async () => {
    runReadError = { message: "PGRST116: mais de uma linha" };
    const { POST } = await import("./route");
    const res = await POST(req(HEARTBEAT));
    expect(res.status).toBe(500);
  });

  it("run_progress grava o passo sem encerrar o run", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(req({ kind: "run_progress", run_id: RUN_ID, step: "banco" }));
    expect(res.status).toBe(200);
    expect(lastUpdate("system_update_runs")).toMatchObject({
      table: "system_update_runs",
      last_step: "banco",
    });
    expect(lastUpdate("system_update_runs")?.status).toBeUndefined();
  });

  it("run_progress quando o update falha → 500", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    updateErrorByTable.system_update_runs = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(req({ kind: "run_progress", run_id: RUN_ID, step: "banco" }));
    expect(res.status).toBe(500);
  });

  it("run_result encerra o run e audita o desfecho, sem tocar em system_version", async () => {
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

  it("⭐ a rodada do banco que o kit manda chega nas três colunas (corpo PLANO, nomes da rota)", async () => {
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({
        kind: "run_result",
        run_id: RUN_ID,
        status: "success",
        log_tail: "ok",
        disputa_de_banco: true,
        retentativas_do_banco: 2,
        passada_do_banco: 3,
      }),
    );

    expect(res.status).toBe(200);
    const writes = updates.filter((u) => u.table === "system_update_runs");
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({
      disputa_de_banco: true,
      retentativas_do_banco: 2,
      passada_do_banco: 3,
    });
    expect(writes[1]).toMatchObject({ status: "success" });
  });

  it("coluna da rodada que o banco recusa NÃO derruba o desfecho: o run fecha assim mesmo", async () => {
    roundWriteError = { message: "column system_update_runs.passada_do_banco does not exist" };
    runRow = { id: RUN_ID, status: "dispatched", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({
        kind: "run_result",
        run_id: RUN_ID,
        status: "success",
        log_tail: "ok",
        disputa_de_banco: true,
        retentativas_do_banco: 2,
        passada_do_banco: 3,
      }),
    );

    expect(res.status).toBe(200);
    const writes = updates.filter((u) => u.table === "system_update_runs");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ status: "success" });
    expect(writes[0]?.finished_at).toBeTruthy();
  });

  it("quando a leitura do run falha no banco → 500, nunca 404", async () => {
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

  it("run_progress quando a leitura do run falha no banco → 500, nunca 404", async () => {
    runReadError = { message: "conexão caiu" };
    const { POST } = await import("./route");
    const res = await POST(req({ kind: "run_progress", run_id: RUN_ID, step: "banco" }));
    expect(res.status).toBe(500);
    expect(updates).toEqual([]);
  });

  it("run_result quando falha ao finalizar o run → 500, sem limpar o pedido e sem auditoria", async () => {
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

  it("recusa reescrever um run que já terminou", async () => {
    runRow = { id: RUN_ID, status: "success", dispatched_at: new Date().toISOString() };
    const { POST } = await import("./route");
    const res = await POST(
      req({ kind: "run_result", run_id: RUN_ID, status: "failed", log_tail: "" }),
    );
    expect(res.status).toBe(409);
    expect(updates).toEqual([]);
  });

  it("recusa corpo com kind desconhecido", async () => {
    const { POST } = await import("./route");
    expect((await POST(req({ kind: "sei-la" }))).status).toBe(422);
  });
});

describe("POST /api/v1/system/agent — a volta automática (#2757)", () => {
  /** The agent's message: the outcome goes in the `ok` FIELD, measured by `update.sh`. */
  const VOLTA = {
    kind: "rollback",
    returned_to: "1.4.2",
    failed_version: "1.5.0",
    ok: true,
    reason: "o site não respondeu em 2 healthchecks seguidos logo depois da atualização",
  };

  it("⭐ grava a volta como run fechado: para onde voltou, de onde, a hora e o motivo", async () => {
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

  it("audita a volta como fim de atualização, dizendo que foi automática", async () => {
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

  it("⭐ volta que NÃO terminou (ok:false) fecha como `failed` — e a auditoria conta o mesmo desfecho", async () => {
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

  it("volta de agente ANTERIOR a este contrato (sem `ok`) fecha como `failed`: sem prova de que terminou, a tela não afirma", async () => {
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

  it("recusa volta sem a versão de origem (o aviso diria 'voltou para a undefined')", async () => {
    const { POST } = await import("./route");
    const res = await POST(req({ ...VOLTA, returned_to: "" }));
    expect(res.status).toBe(422);
    expect(inserts).toEqual([]);
  });

  it("quando o banco recusa a linha → 500, e o agente fica sabendo (nada de 200 otimista)", async () => {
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

describe("força limitada ao código do agente em execução", () => {
  it("entrega a intenção booleana persistida no run", async () => {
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

  it("pedido antigo sem booleano mantém false", async () => {
    runRow = { id: RUN_ID, status: "dispatched", to_version: "v1.0.0" };
    const { POST } = await import("./route");
    const body = await (await POST(req(HEARTBEAT))).json();
    expect(body.data.force_requested).toBe(false);
  });

  it("o helper novo não concede capacidade ao agente antigo que não a anuncia", async () => {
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

  it("o anúncio explícito do próprio agente chega à observação persistida", async () => {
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

it("não entrega força já enfileirada ao agente que perdeu a capacidade", async () => {
  runRow = { id: RUN_ID, status: "dispatched", to_version: "v1.0.0", force_requested: true };
  const { POST } = await import("./route");
  const response = await POST(req(HEARTBEAT));
  expect(response.status).toBe(200);
  expect((await response.json()).data.update_requested).toBe(false);
  expect(lastUpdate("system_update_runs")).toMatchObject({ status: "failed" });
});
