import { describe, expect, it } from "vitest";

import { statusUpdate } from "./status-update";
import type { MessageStatusEvent } from "./webhook";

const NOW = "2026-09-21T12:00:00.000Z";

function event(over: Partial<MessageStatusEvent>): MessageStatusEvent {
  return {
    kind: "message_status",
    wabaId: "waba-1",
    externalId: "wamid.HBg",
    status: "sent",
    recipient: "5571992894634",
    errorCode: null,
    errorTitle: null,
    ...over,
  };
}

describe("statusUpdate", () => {
  it("Stores the reason when Meta rejects delivery", () => {
    const u = statusUpdate(
      event({ status: "failed", errorCode: 131026, errorTitle: "Message Undeliverable" }),
      NOW,
    );
    expect(u.status).toBe("failed");
    expect(u.error_code).toBe("131026");
    expect(u.error_message).toBe("Message Undeliverable");
  });

  it("Timestamps delivery and reading instead of flattening everything to sent", () => {
    expect(statusUpdate(event({ status: "delivered" }), NOW)).toMatchObject({
      status: "sent",
      delivered_at: NOW,
    });
    expect(statusUpdate(event({ status: "read" }), NOW)).toMatchObject({
      delivered_at: NOW,
      read_at: NOW,
    });
  });

  it("Invents neither timestamp nor error for raw sent", () => {
    const u = statusUpdate(event({ status: "sent" }), NOW);
    expect(u).toEqual({ status: "sent", updated_at: NOW });
  });

  describe("#4316 — delivery time is recorded only once", () => {
    it("(a) delivered saves delivered_at without touching read_at", () => {
      const u = statusUpdate(event({ status: "delivered" }), NOW, { delivered_at: null });
      expect(u).toMatchObject({ status: "sent", delivered_at: NOW });
      expect(u).not.toHaveProperty("read_at");
    });

    it("(b) read preserves the existing delivered_at", () => {
      const DELIVERED_BEFORE = "2026-09-21T11:59:30.000Z";
      const u = statusUpdate(event({ status: "read" }), NOW, {
        delivered_at: DELIVERED_BEFORE,
      });
      expect(u).toMatchObject({ status: "sent", read_at: NOW });
      expect(u.delivered_at).toBeUndefined();
    });

    it("(c) read without prior delivery timestamps delivery once", () => {
      const u = statusUpdate(event({ status: "read" }), NOW, { delivered_at: null });
      expect(u).toMatchObject({ delivered_at: NOW, read_at: NOW });
    });
  });
});
