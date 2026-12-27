import { describe, expect, it } from "vitest";

import { __test_fitToBudget } from "@/lib/agent-engine/edge/crm/get-lead-context";


describe("fitToBudget — media in context", () => {
  const base = { lead_id: "l1", contact: { name: "x", phone: null, email: null, tags: [], is_blocked: false }, conversation_id: "c1", last_human_decision: null };

  it("media with derivative: present + framed content (agent does not deny the media)", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "audio", body: null, media_url: "u", media_storage_path: "p", media_mime: "audio/ogg", media_derived_text: "quero o tênis 42", sent_at: new Date("2026-07-22T10:00:00Z"), metadata: null },
    ], 100000, "UTC");
    const body = ctx.messages[0]!.body;
    expect(body).toContain("quero o tênis 42");
    expect(body).toContain("an audio");
    expect(body).toMatch(/NEVER reply that you can't see\/hear media/i);
    expect(ctx.messages[0]!.type).toBe("audio");
    expect(ctx.messages[0]!.media_storage_path).toBe("p");
  });

  it("Derived SEM media still falls into the [type] marker", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "image", body: null, media_url: "u", media_storage_path: "p", media_mime: "image/jpeg", media_derived_text: null, sent_at: new Date("2026-07-22T10:00:00Z"), metadata: null },
    ], 100000, "UTC");
    expect(ctx.messages[0]!.body).toBe("[image]");
  });

  it("unaltered plain text", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "text", body: "oi", media_url: null, media_storage_path: null, media_mime: null, media_derived_text: null, sent_at: new Date("2026-07-22T10:00:00Z"), metadata: null },
    ], 100000, "UTC");
    expect(ctx.messages[0]!.body).toBe("oi");
  });

  it("media with CAPTION and derivative — the two coexist, caption does not mask the description", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "image", body: "quero esse", media_url: "u", media_storage_path: "p", media_mime: "image/jpeg", media_derived_text: "tênis vermelho tamanho 42", sent_at: new Date("2026-07-22T10:00:00Z"), metadata: null },
    ], 100000, "UTC");
    expect(ctx.messages[0]!.body).toContain("quero esse");
    expect(ctx.messages[0]!.body).toContain("tênis vermelho");
  });
});
