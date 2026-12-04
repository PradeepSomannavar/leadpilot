import { describe, expect, it } from "vitest";

import { paraLinhaDeExecucao } from "@/app/api/v1/ai/agents/[id]/runs/route";

const ORG = "22222222-2222-4222-8222-222222222222";
const AGENT = "88888888-8888-4888-8888-888888888888";

function call(over: Record<string, unknown> = {}) {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    organization_id: ORG,
    agent_id: AGENT,
    contact_id: null,
    purpose: "agent_turn",
    status: "ok",
    error_code: null,
    error_message: null,
    input_tokens: 22270,
    output_tokens: 115,
    cost_cents: 1.5,
    latency_ms: 14354,
    created_at: "2026-08-30T16:58:38.199Z",
    ...over,
  } as never;
}

describe("Executions tab — llm_calls translated to the screen", () => {
  it("an OK turn becomes 'completed' — the vocabulary that the badge knows how to draw", () => {
    const row = paraLinhaDeExecucao(call());


    expect(row["status"]).toBe("completed");
  });

  it("a turn with ERROR becomes 'failed' and preserves the reason", () => {
    const row = paraLinhaDeExecucao(
      call({ status: "erro", error_code: "rate_limit", error_message: "429 do provedor" }),
    );
    expect(row["status"]).toBe("failed");


    expect(row["error_code"]).toBe("rate_limit");
    expect(row["error_message"]).toBe("429 do provedor");
  });

  it("shift numbers come to the screen with the names she uses", () => {
    const row = paraLinhaDeExecucao(call());
    expect(row["tokens_in"]).toBe(22270);
    expect(row["tokens_out"]).toBe(115);
    expect(row["latency_ms"]).toBe(14354);
    expect(row["cost_cents"]).toBe(1.5);

    expect(row["started_at"]).toBe("2026-08-30T16:58:38.199Z");
  });

  it("what llm_calls does NOT have comes out null — never zero manufactured", () => {
    const row = paraLinhaDeExecucao(call());


    expect(row["steps_count"]).toBeNull();
    expect(row["tool_calls"]).toBeNull();
    expect(row["agent_version_id"]).toBeNull();
  });

  it("unknown status does not become 'completed' by accident", () => {


    const row = paraLinhaDeExecucao(call({ status: "cancelado" }));
    expect(row["status"]).toBe("cancelado");
  });

  it("the preview (Test button) comes out as a dry-run; the production shift does not", () => {


    expect(paraLinhaDeExecucao(call({ purpose: "agent_preview" }))["is_dry_run"]).toBe(true);
    expect(paraLinhaDeExecucao(call({ purpose: "agent_turn" }))["is_dry_run"]).toBe(false);


    const preview = paraLinhaDeExecucao(call({ purpose: "agent_preview" }));
    expect(preview["agent_version_id"]).toBeNull();
    expect(preview["id"]).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  });

  it("ASSISTED mode draft is actual execution, not testing", () => {


    const assisted = paraLinhaDeExecucao(call({ purpose: "agent_preview", contact_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }));
    expect(assisted["is_dry_run"]).toBe(false);
  });

  it("missing or unknown purpose does not become dry-run by accident", () => {
    expect(paraLinhaDeExecucao(call({ purpose: null }))["is_dry_run"]).toBe(false);
    expect(paraLinhaDeExecucao(call({ purpose: "classify_stage" }))["is_dry_run"]).toBe(false);
  });

  it("execution loads the agent — this is what allows the tab to filter", () => {
    const row = paraLinhaDeExecucao(call());
    expect(row["agent_id"]).toBe(AGENT);
  });
});
