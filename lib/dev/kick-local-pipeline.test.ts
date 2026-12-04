import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/event-log/drain", () => ({
  drainEventLog: vi.fn(async () => ({ drained: 0 })),
}));
vi.mock("@/lib/event-log/register-handlers", () => ({
  ensureHandlersRegistered: vi.fn(),
}));

import { drenarEventosDoInbound, kickLocalPipeline } from "@/lib/dev/kick-local-pipeline";
import { env } from "@/lib/env";
import { drainEventLog } from "@/lib/event-log/drain";

describe("kickLocalPipeline", () => {
  it("Does not propagate contact-tick errors: webhook contract forbids 5xx", async () => {
    const admin = {
      from: () => ({
        select: () => ({
          eq: () => ({
            in: () => {
              throw new Error("boom do mock");
            },
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      kickLocalPipeline(admin, {
        organizationId: "org",
        contactId: "contact",
      }),
    ).resolves.toBeUndefined();
  });

  it("Wakes the existing wait before applying text, not afterward", () => {
    const src = readFileSync(join(process.cwd(), "lib/dev/kick-local-pipeline.ts"), "utf8");
    const wake = src.indexOf("await acordarFollowupPorInbound(admin, inbound)");
    const apply = src.indexOf("await aplicarTextoNosFollowups(admin, inbound)");
    expect(wake).toBeGreaterThan(0);
    expect(apply).toBeGreaterThan(wake);
  });
});

describe("drenarEventosDoInbound — webhook does not drain everyone's queue when a worker exists", () => {
  const ENV_ORIGINAL = env.EVENT_LOG_WORKER_DRAINS;
  const adminThatFailure = {
    from: () => {
      throw new Error("sem banco neste teste");
    },
  } as unknown as SupabaseClient;
  const INBOUND = { organizationId: "org-1", contactId: "contato-1", messageId: "msg-1", texto: "oi" };

  beforeEach(() => {
    vi.mocked(drainEventLog).mockClear();
  });
  afterEach(() => {
    env.EVENT_LOG_WORKER_DRAINS = ENV_ORIGINAL;
  });

  it("With a draining worker, request draining covers only the organization and contact-enrollment triggers", async () => {
    env.EVENT_LOG_WORKER_DRAINS = "true";
    await drenarEventosDoInbound(adminThatFailure, INBOUND);

    expect(drainEventLog).toHaveBeenCalledTimes(1);
    const [, opts] = vi.mocked(drainEventLog).mock.calls[0]!;
    expect(opts?.escopo?.organizationId).toBe("org-1");
    expect([...(opts?.escopo?.handlers ?? [])].sort()).toEqual([
      "followup-gatilho-lead.v1",
      "followup-gatilho-retorno.v1",
    ]);
  });

  it("Without a worker, an empty variable preserves previous global draining", async () => {
    env.EVENT_LOG_WORKER_DRAINS = "";
    await drenarEventosDoInbound(adminThatFailure, INBOUND);

    expect(drainEventLog).toHaveBeenCalledTimes(1);
    expect(vi.mocked(drainEventLog).mock.calls[0]).toEqual([adminThatFailure]);
  });

  it("Explicit `false` in .env also restores global draining", async () => {
    env.EVENT_LOG_WORKER_DRAINS = "false";
    await drenarEventosDoInbound(adminThatFailure, INBOUND);

    expect(vi.mocked(drainEventLog).mock.calls[0]).toEqual([adminThatFailure]);
  });

  it("Without a message during capture, there is no organization scope and draining remains global", async () => {
    env.EVENT_LOG_WORKER_DRAINS = "true";
    await drenarEventosDoInbound(adminThatFailure);

    expect(vi.mocked(drainEventLog).mock.calls[0]).toEqual([adminThatFailure]);
  });
});
