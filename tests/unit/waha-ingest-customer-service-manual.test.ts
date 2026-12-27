import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";



const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  AI_GATEWAY_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_BASE_URL: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/health", () => ({ synchronizeConnectionHealth: vi.fn(async () => {}) }));

import { dispatchWahaEvent } from "@/lib/waha/ingest";
import { SILENCE_DURATION_MS } from "@/lib/escalation/customer-service-manual";

const ORG = "org-1";
const SESSION = { id: "sess-1", organization_id: ORG, is_warmup_complete: true, warmup_started_at: null };

interface Capture {
  conversationUpdates: Array<Record<string, unknown>>;
  rpcs: string[];
}

function makeAdmin(cap: Capture, alreadyRegistered: boolean) {
  const table = (name: string) => {
    let selectCols = "";
    let mode: "select" | "insert" | "update" = "select";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (c?: string) => {
        selectCols = c ?? "";
        return chain;
      },
      insert: () => {
        mode = "insert";
        return chain;
      },
      update: (p: Record<string, unknown>) => {
        mode = "update";
        if (name === "conversations") cap.conversationUpdates.push(p);
        return chain;
      },
      eq: () => chain,
      in: () => chain,
      limit: () => chain,
      is: () => chain,


      neq: () => chain,
      gte: () => chain,
      order: () => chain,
      maybeSingle: () => {
        if (name === "messages" && mode === "select") {

          return Promise.resolve({ data: alreadyRegistered ? { id: "eco" } : null, error: null });
        }
        if (name === "messages" && mode === "insert") {
          return Promise.resolve({ data: { id: "msg-nova" }, error: null });
        }
        if (name === "conversations" && selectCols.includes("bot_silenced_until")) {
          return Promise.resolve({ data: { bot_silenced_until: null }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(r),
    };
    return chain;
  };
  return {
    from: (n: string) => table(n),
    rpc: (fn: string) => {
      cap.rpcs.push(fn);
      if (fn === "fn_upsert_wa_contact") return Promise.resolve({ data: "contact-1", error: null });
      if (fn === "fn_upsert_wa_conversation") return Promise.resolve({ data: "conv-1", error: null });
      return Promise.resolve({ data: null, error: null });
    },
  } as never;
}

const envelopeFromMe = {
  event: "message.any",
  payload: {
    id: "true_5511999999999@c.us_ABCD",
    fromMe: true,
    to: "5511999999999@c.us",
    body: "Oi! Já te respondo com os detalhes.",
    type: "text",
    timestamp: Math.floor(Date.now() / 1000),
  },
};

beforeEach(() => vi.clearAllMocks());

describe("R8 · manual response via cell phone pauses the AI", () => {
  it("message fromMe GENUINE → writes bot_silenced_until with DEADLINE + trail, without touching authorization", async () => {
    const cap: Capture = { conversationUpdates: [], rpcs: [] };
    const before = Date.now();
    await dispatchWahaEvent(makeAdmin(cap, false), SESSION, envelopeFromMe, "req-1");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause).toBeDefined();

    expect(pause!.bot_silenced_until).not.toBe("infinity");
    const until = new Date(String(pause!.bot_silenced_until)).getTime();
    expect(until).toBeGreaterThanOrEqual(before + SILENCE_DURATION_MS);
    expect(until).toBeLessThanOrEqual(Date.now() + SILENCE_DURATION_MS);
    expect(pause).toHaveProperty("last_handoff_at");
    expect(String(pause!.last_handoff_reason)).toMatch(/manual/i);

    for (const u of cap.conversationUpdates) {
      expect(u).not.toHaveProperty("ai_authorized_at");
    }
  });

  it("echo of the CRM sending itself (already registered) → DOES NOT pause anything", async () => {
    const cap: Capture = { conversationUpdates: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, true), SESSION, envelopeFromMe, "req-2");
    expect(cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined)).toBeUndefined();
  });

  it("zernio: manual output path also calls pauseIaPorAtendimentoManual", () => {
    const source = readFileSync(
      resolve(__dirname, "../../lib/channels/zernio/ingest.ts"),
      "utf-8",
    );
    expect(source).toContain("pauseAiForManualCustomerService");
    expect(source).toMatch(/direction === "outbound"[\s\S]{0,200}pauseAiForManualCustomerService/);
  });
});
