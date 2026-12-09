import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";

describe("groups: those who listen and those who don’t listen", () => {
  it("attendant notification listens to group message", () => {
    expect(webPushInboundHandler.events).toContain("message.group_received");
  });

  it("no other registered consumers listen to message.group_received", async () => {
    const { getRegisteredHandlers } = await import("@/lib/event-log/dispatcher");
    ensureHandlersRegistered();
    const escutam = getRegisteredHandlers()
      .filter((h) => h.events.includes("message.group_received"))
      .map((h) => h.key);
    expect(escutam).toEqual([webPushInboundHandler.key]);
  });

  it("contact listing and campaign audience exclude group contact", () => {
    for (const file of ["app/api/v1/contacts/_handler.ts", "lib/campaigns/consulta-de-audiencia.ts"]) {
      expect(readFileSync(file, "utf8"), file).toMatch(/\.eq\(\s*["']kind["']\s*,\s*["']person["']\s*\)/);
    }
  });
});
