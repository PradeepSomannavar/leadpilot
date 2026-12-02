import { beforeEach, describe, expect, it, vi } from "vitest";

import { verificarTetoMcp } from "@/lib/mcp/rate-limit";
import type { McpAuthResult } from "@/lib/mcp/auth";

const calls: { bucket: string; limit: number; windowSec: number }[] = [];

let counter: Record<string, number> = {};

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async (bucket: string, limit: number, windowSec: number) => {
    calls.push({ bucket, limit, windowSec });
    const count = (counter[bucket] ?? 0) + 1;
    counter[bucket] = count;
    return { allowed: count <= limit, count, limit, window_sec: windowSec };
  },
}));

function auth(over: Partial<McpAuthResult> = {}): McpAuthResult {
  return {
    organizationId: "org-A",
    role: "manager",
    actor: { type: "api_token", id: "tok-1" } as McpAuthResult["actor"],
    apiTokenId: "tok-1",
    scopes: ["mcp:read", "mcp:write"],
    ...over,
  };
}


function alreadyConsumed(bucket: string, n: number): void {
  counter[bucket] = n;
}

beforeEach(() => {
  calls.length = 0;
  counter = {};
});

describe("MCP call ceiling", () => {
  it("S1 — refuses the call that goes beyond the token ceiling", async () => {
    alreadyConsumed("mcp:tok:tok-1", 60);
    await expect(verificarTetoMcp(auth(), "read")).rejects.toMatchObject({
      mcpCode: -32004,
      httpStatus: 429,
    });
  });

  it("S1b — call inside ceiling goes through", async () => {
    await expect(verificarTetoMcp(auth(), "read")).resolves.toBeUndefined();
  });

  it("S2 — reading does not consume the write quota", async () => {
    alreadyConsumed("mcp:w:tok-1", 30);

    await expect(verificarTetoMcp(auth(), "read")).resolves.toBeUndefined();
    expect(calls.some((c) => c.bucket === "mcp:w:tok-1")).toBe(false);
  });

  it("S3 — writing has its own ceiling, tighter than that of the token", async () => {
    alreadyConsumed("mcp:w:tok-1", 30);
    await expect(verificarTetoMcp(auth(), "write")).rejects.toMatchObject({
      mcpCode: -32004,
    });

    expect(counter["mcp:tok:tok-1"] ?? 0).toBeLessThanOrEqual(1);
  });

  it("S4 — cap per organization is aggregated across tokens", async () => {
    alreadyConsumed("mcp:org:org-A", 600);

    await expect(
      verificarTetoMcp(auth({ apiTokenId: "tok-2" }), "read"),
    ).rejects.toMatchObject({ mcpCode: -32004 });
  });

  it("S5 — one organization on the roof does not affect the other", async () => {
    alreadyConsumed("mcp:org:org-A", 600);
    await expect(
      verificarTetoMcp(auth({ organizationId: "org-B", apiTokenId: "tok-9" }), "read"),
    ).resolves.toBeUndefined();
  });

  it("uses numbers from Spec 11 §7 — 60 per token, 600 per org, 30 per write", async () => {
    await verificarTetoMcp(auth(), "write");
    const byBucket = Object.fromEntries(calls.map((c) => [c.bucket, c.limit]));
    expect(byBucket["mcp:tok:tok-1"]).toBe(60);
    expect(byBucket["mcp:org:org-A"]).toBe(600);
    expect(byBucket["mcp:w:tok-1"]).toBe(30);
    expect(calls.every((c) => c.windowSec === 60)).toBe(true);
  });

  it("S6 — refusal tells you when to try again", async () => {
    alreadyConsumed("mcp:tok:tok-1", 60);
    await expect(verificarTetoMcp(auth(), "read")).rejects.toThrow(/60s|minuto/i);
  });

  it("handoff counts as read — does not consume write quota", async () => {
    alreadyConsumed("mcp:w:tok-1", 30);
    await expect(verificarTetoMcp(auth(), "handoff")).resolves.toBeUndefined();
  });
});
