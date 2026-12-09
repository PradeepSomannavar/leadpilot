import { describe, expect, it } from "vitest";

import {
  assertMeetingDeliveryPg,
  assertMeetingDeliverySupabase,
  MeetingDeliveryBlockedError,
} from "@/lib/calendar/meet-delivery";
import type { Queryable } from "@/lib/agent-engine/queue/queue";
import type { SupabaseClient } from "@supabase/supabase-js";

const CONTEXT = {
  organizationId: "22222222-2222-4222-8222-222222222222",
  jobId: "33333333-3333-4333-8333-333333333333",
  jobClaim: { worker_id: "w", acquired_at: "2026-10-15T00:00:00Z" },
} as Parameters<typeof assertMeetingDeliveryPg>[1];


function policyLocal(over: Record<string, unknown> = {}) {
  return {
    current: true,
    human_command: false,
    contact_id: "55555555-5555-4555-8555-555555555555",
    channel_session_id: "66666666-6666-4666-8666-666666666666",
    force_human: false,
    ai_opt_out: false,
    ai_gate: null,
    ai_authorized_at: null,
    assignee_kind: "ai",
    bot_silenced_until: null,
    ...over,
  };
}

const pg = (policy: unknown) =>
  ({ query: async () => ({ rows: [{ policy }] }) }) as unknown as Queryable;
const supa = (data: unknown, error: unknown = null) =>
  ({ rpc: async () => ({ data, error }) }) as unknown as SupabaseClient;

describe("sending the agenda link and always marking human service", () => {
  it("control: contact without the brand is released", async () => {
    await expect(assertMeetingDeliveryPg(pg(policyLocal()), CONTEXT)).resolves.toMatchObject({
      humanCommand: false,
    });
  });

  it("brand on with force_human off: refusal due to brand reason", async () => {
    const p = policyLocal({ ai_opt_out: true, force_human: false });
    await expect(assertMeetingDeliveryPg(pg(p), CONTEXT)).rejects.toMatchObject({
      reason: "ai_opt_out",
    });
    await expect(assertMeetingDeliverySupabase(supa(p), CONTEXT)).rejects.toBeInstanceOf(
      MeetingDeliveryBlockedError,
    );
  });

  it("policy without the mark (outdated bank) is declined, never read as off", async () => {
    const { ai_opt_out: ausente, ...withoutBrand } = policyLocal();
    await expect(assertMeetingDeliveryPg(pg(withoutBrand), CONTEXT)).rejects.toThrow();
  });

  it("policy reading failing: refusal", async () => {
    await expect(
      assertMeetingDeliverySupabase(supa(null, { message: "conexao caiu" }), CONTEXT),
    ).rejects.toMatchObject({ message: "conexao caiu" });
    const broken = {
      query: async () => {
        throw new Error("conexao caiu");
      },
    } as unknown as Queryable;
    await expect(assertMeetingDeliveryPg(broken, CONTEXT)).rejects.toThrow("conexao caiu");
  });

  it("human command keeps sending: the brand silences the AI, not the person", async () => {
    const p = policyLocal({ ai_opt_out: true, force_human: true, human_command: true });
    await expect(assertMeetingDeliveryPg(pg(p), CONTEXT)).resolves.toMatchObject({
      humanCommand: true,
    });
  });
});
