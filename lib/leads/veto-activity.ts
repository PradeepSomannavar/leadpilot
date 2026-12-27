import type pg from "pg";

import { emitAgentActivityForContact } from "@/lib/leads/agent-activity";

export interface VetoActivityInput {
  pool: pg.Pool;
  organizationId: string;

  contactId: string;

  traceId: string;
  gate: string;
  code: string;
  agentId?: string | null;

  textoBarrado?: string;

  trecho?: string | null;
}


export async function emitVetoActivity(
  input: VetoActivityInput,
): Promise<{ routed: boolean; reason?: string }> {
  const r = await emitAgentActivityForContact({
    pool: input.pool,
    organizationId: input.organizationId,
    contactId: input.contactId,
    type: "send_vetoed",


    sourceModule: "agent_guardrails",
    sourceId: input.traceId,
    evidence: { trace_ids: [input.traceId] },
    agentId: input.agentId ?? null,
    reason: vetoReason(input.gate, input.code, input.trecho),
    payload: {
      gate: input.gate,
      code: input.code,
      ...(input.textoBarrado !== undefined ? { texto_barrado: input.textoBarrado } : {}),
      ...(input.trecho ? { trecho: input.trecho } : {}),
    },
  });
  return r.routed ? { routed: true } : { routed: false, reason: r.reason };
}


export function vetoReason(gate: string, code: string, excerpt?: string | null): string {
  if (gate === "commercial_restriction") {
    const base = "I didn't send it: the message touched on amounts or negotiation, which are only handled by the team";
    return excerpt ? `${base} (the text had "${excerpt}")` : base;
  }

  if (gate === "stop" && code === "atendimento_com_humano") return "I didn't send it: the conversation is with the team";
  const byGate: Record<string, string> = {
    stop: "Didn't send: the contact asked to stop receiving messages",
    window: "Didn't send: outside the allowed time window",
    pacing: "Didn't send: sending rate limit reached",
    budget: "Didn't send: AI budget exhausted",
    warmup: "Didn't send: number still warming up",
    promise: "Didn't send: the message promised something I can't guarantee",
    internal_vocabulary:
      "Didn't send: the message used internal system terms the client shouldn't see",
    near_dup:
      "I didn't send it: the agent was going to repeat almost the same message already sent in this conversation",
    teto_de_respostas:
      "I didn't send it: this conversation has already received many automatic replies in a short time — there may be a bot on the other side; the team was notified in the Hub",
  };
  return byGate[gate] ?? `I didn't send it: blocked by the rule "${gate}" (${code})`;
}
