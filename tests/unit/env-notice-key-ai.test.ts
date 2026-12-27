import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PREFIX = "[env] No AI key";

function environmentMinimum(): void {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://teste.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-teste");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-teste");

  vi.stubEnv("AI_GATEWAY_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("OPENAI_API_KEY", "");

  vi.stubEnv("IMPERSONATE_COOKIE_SECRET", "x".repeat(32));
}

async function noticesBoot(): Promise<string[]> {
  const notices: string[] = [];
  vi.spyOn(console, "warn").mockImplementation((...args) => {
    notices.push(args.join(" "));
  });

  await import("@/lib/env");
  return notices;
}

beforeEach(() => {
  vi.resetModules();
  environmentMinimum();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("AI key warning on boot", () => {
  it("no key in the environment, it only says what boot knows", async () => {
    const notices = await noticesBoot();
    const notice = notices.find((text) => text.startsWith(PREFIX));

    expect(notice).toBeDefined();
    expect(notice).toContain("in the environment");
    expect(notice).toContain("AI › Credentials");
    expect(notice).not.toContain("o agente vai pular toda resposta");
    expect(notice).not.toContain("ai_gateway_key_missing");
  });

  it("with a key in the room, it does not issue an absence notice", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "openrouter-teste");

    const notices = await noticesBoot();

    expect(notices.some((text) => text.startsWith(PREFIX))).toBe(false);
  });

  it("with only OPENAI_API_KEY in the environment, it also does not issue", async () => {
    vi.stubEnv("OPENAI_API_KEY", "openai-teste");

    const notices = await noticesBoot();

    expect(notices.some((text) => text.startsWith(PREFIX))).toBe(false);
  });
});
