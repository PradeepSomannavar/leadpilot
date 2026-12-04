import { describe, expect, it } from "vitest";

import { JobSettledError } from "@/lib/agent-engine/agent/inbound-turn";
import { reciboDoTraco } from "@/lib/agent-engine/agent/recibo-do-traco";

const ID = "b3201000-0000-4000-8000-000000000001";

function row(fields: Record<string, unknown>) {
  return {
    id: ID,
    job_id: ID,
    preview_run_id: null,
    conversation_id: ID,
    contact_id: ID,
    agent_id: ID,
    agent_version_id: ID,
    is_dry_run: false,
    status: "aborted",
    abort_reason: null,
    error_code: null,
    provider: "openai",
    model: "gpt-4.1-mini",
    messages_sent: 0,
    historico_mensagens: null,
    tokens_in: 0,
    tokens_out: 0,
    cost_cents: 0,
    latency_ms: 0,
    skills: [],
    ferramentas: [],
    ferramentas_truncadas: false,
    kb_sources: [],
    created_at: new Date().toISOString(),
    ...fields,
  } as never;
}

describe("dash receipt know shift postponed", () => {
  it("the code that the postponed shift writes reaches the entire reader", () => {
    const error = new JobSettledError("envio fixo vetado pelo sink (is_blocked)");
    expect(error.name).toBe("job_settled");

    const receipt = reciboDoTraco(row({ status: "aborted", error_code: error.name }));
    expect(receipt.error_code).toBe("job_settled");
  });

  it("free text keeps turning internal_error", () => {
    const receipt = reciboDoTraco(
      row({ status: "failed", error_code: "o cliente pediu desconto e o modelo enrolou" }),
    );
    expect(receipt.error_code).toBe("internal_error");
  });
});
