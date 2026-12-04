import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";

const ENV = "AUTH_RATE_LIMIT_LOGIN_IP";


async function loadsLimits(value?: string) {
  vi.resetModules();
  if (value === undefined) delete process.env[ENV];
  else process.env[ENV] = value;
  return import("@/lib/auth/rate-limit");
}

describe("ceiling per login IP", () => {
  const original = process.env[ENV];
  beforeEach(() => {
    delete process.env[ENV];
  });
  afterEach(() => {
    if (original === undefined) delete process.env[ENV];
    else process.env[ENV] = original;
    vi.resetModules();
  });

  it("WITHOUT env, the production default applies (the guard that prevents the default from leaking)", async () => {
    const m = await loadsLimits(undefined);
    expect(m.AUTH_LIMITS.login.ip).toBe(m.__LOGIN_IP_DEFAULT_PARA_TESTE);
    expect(m.AUTH_LIMITS.login.ip, "o default de produção mudou sem alguém decidir").toBe(60);
  });

  it("WITH a valid env, the CI can loosen it (otherwise the fix won't fix anything)", async () => {
    const m = await loadsLimits("500");
    expect(m.AUTH_LIMITS.login.ip).toBe(500);
  });

  it.each([
    ["texto", "muitos"],
    ["zero", "0"],
    ["negativo", "-1"],
    ["vazio", ""],
  ])("invalid env (%s) falls to default — CLOSED failure, not open", async (n, v) => {
    const m = await loadsLimits(v);
    expect(m.AUTH_LIMITS.login.ip).toBe(60);
  });

  it("the ceiling per ACCOUNT remains NOT configurable (it is what bars brute force)", async () => {
    const withEnv = await loadsLimits("500");
    expect(withEnv.AUTH_LIMITS.login.id, "o teto por conta reagiu ao env de IP").toBe(5);

    const withoutEnv = await loadsLimits(undefined);
    expect(withoutEnv.AUTH_LIMITS.login.id).toBe(5);
    expect(withoutEnv.AUTH_LIMITS.login.windowSec).toBe(300);
  });
});
