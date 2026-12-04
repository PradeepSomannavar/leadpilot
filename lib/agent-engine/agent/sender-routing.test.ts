import { describe, expect, it, vi } from "vitest";
import { agentePorRemetente, telefoneDoCanal } from "./sender-routing";
import { senderRoutesSchema, telefoneDoRemetente } from "@/lib/ai/agents/sender-routes";
import type { LoadedRouter } from "./router-config";

const internal = "11111111-1111-4111-8111-111111111111";
const audience = "22222222-2222-4222-8222-222222222222";
const router = {
  fallbackAgentId: audience,
  senderRoutes: [{ phone: "+5511999998888", agent_id: internal }],
} as LoadedRouter;
const input = { tenantId: "org-a", conversationId: "conv-a", channelSessionId: "canal-a" };

describe("deterministic sender-based routing", () => {
  it("normalizes presentation only, without approximating identities", () => {
    expect(telefoneDoRemetente("+55 (11) 99999-8888")).toBe("+5511999998888");
    expect(telefoneDoRemetente("sou a secretaria +5511999998888")).toBeNull();
    expect(telefoneDoRemetente("5511999998888@lid")).toBeNull();
    expect(telefoneDoRemetente("551199998888")).not.toBe("+5511999998888");
  });
  it("rejects normalized duplicates and invalid references", () => {
    expect(
      senderRoutesSchema.safeParse([
        { phone: "+55 (11) 99999-8888", agent_id: internal },
        { phone: "+5511999998888", agent_id: audience },
      ]).success,
    ).toBe(false);
    expect(
      senderRoutesSchema.safeParse([{ phone: "+5511999998888", agent_id: "inventado" }]).success,
    ).toBe(false);
  });
  it("selects using the channel's recorded inbound chat, filtering company and channel", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ external_id: "false_5511999998888@c.us_3EB0AA" }] });
    const out = await agentePorRemetente({ query }, input, router);
    expect(out.agentId).toBe(internal);
    expect(query.mock.calls[0]?.[1]).toEqual(["org-a", "conv-a", "canal-a"]);
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("ct.organization_id=cv.organization_id");
    expect(sql).toContain("not cv.is_group");
    expect(sql).toContain("m.direction='inbound'");
    expect(sql).toContain("m.sent_via='external_device'");

    expect(sql).not.toContain("phone_number");
  });
  it("record phone does not select the agent; inbound chat does", async () => {

    const query = vi.fn().mockResolvedValue({
      rows: [{ phone_number: "+5511999998888", external_id: "false_5511888887777@c.us_3EB0BB" }],
    });
    const out = await agentePorRemetente({ query }, input, router);
    expect(out.agentId).toBeNull();
  });
  it("chat without ninth digit matches the route number", () => {
    expect(telefoneDoCanal("false_551199998888@c.us_3EB0CC")).toBe("+5511999998888");
    expect(telefoneDoCanal("false_5511999998888@s.whatsapp.net_3EB0CC")).toBe("+5511999998888");
  });
  it("chat without phone, id without chat or malformed chat identifies nobody", () => {
    for (const id of [
      "false_100000000000001@lid_3EB0DD",
      "3EB0DD",
      "false_5511999998888@g.us_3EB0DD",
      "false_+5511999998888@c.us_3EB0DD",
      null,
    ]) {
      expect(telefoneDoCanal(id), String(id)).toBeNull();
    }
  });
  it("no inbound, different number or null does not select the internal agent", async () => {
    for (const rows of [
      [],
      [{ external_id: "false_5511888887777@c.us_X" }],
      [{ external_id: null }],
      [{ external_id: "false_100000000000001@lid_X" }],
    ]) {
      const out = await agentePorRemetente(
        { query: vi.fn().mockResolvedValue({ rows }) },
        input,
        router,
      );
      expect(out.agentId).toBeNull();
      expect(out.reserved.has(internal)).toBe(true);
    }
  });
  it("fails closed for invalid configuration or internal fallback", async () => {
    const db = { query: vi.fn() };
    await expect(
      agentePorRemetente(db, input, { ...router, fallbackAgentId: internal }),
    ).rejects.toThrow("public_fallback");
    await expect(
      agentePorRemetente(db, input, { ...router, senderRoutes: "errado" }),
    ).rejects.toThrow("invalid");
    expect(db.query).not.toHaveBeenCalled();
  });
});
