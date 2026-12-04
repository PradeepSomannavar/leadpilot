import { describe, it, expect, vi } from "vitest";

import {
  emitLeadActivity,
  actorParaAtividade,
  stageChangeReason,
} from "./activity-emitter";
import type { Actor } from "@/lib/api/handlers/types";


function supabaseFake(error?: string) {
  const inserts: Record<string, unknown>[] = [];
  const client = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        return Promise.resolve({ error: error ? { message: error } : null });
      },
    }),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, inserts };
}

const base = {
  organizationId: "org-1",
  leadId: "lead-1",
  type: "stage_changed" as const,
  sourceModule: "crm",
  reason: "Moved from A to B",
};

describe("actorParaAtividade", () => {
  it("user becomes 'user' with performed_by_user_id", () => {
    expect(actorParaAtividade({ type: "user", id: "u-1" })).toEqual({
      kind: "user",
      userId: "u-1",
      agentId: null,
    });
  });

  it("agent becomes 'ai' with actor_agent_id", () => {
    expect(actorParaAtividade({ type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" })).toEqual({
      kind: "ai",
      userId: null,
      agentId: "ag-1",
    });
  });

  it("RUN id in `id` does NOT become actor_agent_id: loses attribution, not row", () => {
    expect(
      actorParaAtividade({ type: "ai_agent", id: "run-abc", role: "agent" }),
    ).toEqual({ kind: "ai", userId: null, agentId: null });
  });

  it("webhook becomes 'system': product acted, not a person", () => {
    expect(actorParaAtividade({ type: "webhook_source", id: "wh-1" })).toEqual({
      kind: "system",
      userId: null,
      agentId: null,
    });
  });
});

describe("emitLeadActivity", () => {
  it("stores human actor with acting user's id", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, { ...base, actor: { type: "user", id: "u-1" } });
    expect(inserts[0]).toMatchObject({
      actor_kind: "user",
      performed_by_user_id: "u-1",
      actor_agent_id: null,
      reason: "Moved from A to B",
    });
  });

  it("agent WITH evidence stores 'ai' and retains evidence", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
      evidence: { run_ids: ["run-1"] },
    });
    expect(inserts[0]).toMatchObject({
      actor_kind: "ai",
      actor_agent_id: "ag-1",
      evidence: { run_ids: ["run-1"] },
    });
  });



  it("agent WITHOUT evidence becomes 'system' without losing actor_agent_id", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
    });
    expect(inserts[0]).toMatchObject({
      actor_kind: "system",
      actor_agent_id: "ag-1",
      evidence: null,
    });
  });

  it("EMPTY evidence arrays count as no evidence (constraint gap)", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
      evidence: { run_ids: [], trace_ids: [] },
    });
    expect(inserts[0]).toMatchObject({ actor_kind: "system", evidence: null });
  });

  it("trace_ids alone supports AI attribution", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
      evidence: { trace_ids: ["trace-1"] },
    });
    expect(inserts[0]).toMatchObject({ actor_kind: "ai" });
  });

  it("llm_call_ids alone supports AI attribution (turn evidence)", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
      evidence: { llm_call_ids: ["call-1"] },
    });
    expect(inserts[0]).toMatchObject({
      actor_kind: "ai",
      evidence: { llm_call_ids: ["call-1"] },
    });
  });

  it("EMPTY llm_call_ids does not support attribution: degrades to system like other two", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
      evidence: { llm_call_ids: [] },
    });
    expect(inserts[0]).toMatchObject({ actor_kind: "system", evidence: null });
  });

  it("database failure returns, does NOT throw: timeline does not break operation", async () => {
    const { client } = supabaseFake("boom");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await emitLeadActivity(client, { ...base, actor: { type: "user", id: "u-1" } });
    expect(r).toEqual({ ok: false, error: "boom" });
    spy.mockRestore();
  });

  it("source_id points to SOURCE and is not mixed with evidence", async () => {
    const { client, inserts } = supabaseFake();
    await emitLeadActivity(client, {
      ...base,
      sourceId: "lead-1",
      actor: { type: "ai_agent", id: "ag-1", agent_id: "ag-1", role: "agent" },
      evidence: { run_ids: ["run-1"] },
    });
    expect(inserts[0]!.source_id).toBe("lead-1");
    expect(JSON.stringify(inserts[0]!.evidence)).not.toContain("lead-1");
  });
});

describe("stageChangeReason", () => {
  it("both names state from and to", () => {
    expect(stageChangeReason("Avaliação", "Sent proposal")).toBe(
      "Moved from Avaliação to Sent proposal",
    );
  });

  it("missing source name still states destination, never UUID", () => {
    expect(stageChangeReason(null, "Negociação")).toBe("Moved to Negociação");
    expect(stageChangeReason(null, null)).toBe("Changed stage");
  });
});

describe("accepted actor types", () => {
  it("every API Actor maps to a valid database actor_kind", () => {
    const actors: Actor[] = [
      { type: "user", id: "u" },
      { type: "ai_agent", id: "a", role: "agent" },
      { type: "webhook_source", id: "w" },
    ];
    for (const a of actors) {
      expect(["user", "ai", "system", "rule", "contact"]).toContain(actorParaAtividade(a).kind);
    }
  });
});
