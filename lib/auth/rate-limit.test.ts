import { beforeEach, describe, expect, it, vi } from "vitest";

import { headers } from "next/headers";

vi.mock("next/headers", () => ({ headers: vi.fn() }));

function withIp(ip: string) {
  vi.mocked(headers).mockResolvedValue({
    get: (k: string) => (k === "x-forwarded-for" ? ip : null),
  } as never);
}

describe("authRateLimited", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("blocks when the IP cap is exceeded", async () => {
    const { authRateLimited } = await import("./rate-limit");
    withIp("203.0.113.10");
    const limits = { ip: 3, windowSec: 300 };

    const verdict: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      verdict.push(await authRateLimited("teste_ip", null, limits));
    }

    expect(verdict).toEqual([false, false, false, true]);
  });

  it("blocks by identifier even with a different IP on every attempt", async () => {
    const { authRateLimited } = await import("./rate-limit");
    const limits = { ip: 100, id: 2, windowSec: 300 };
    const target = "vitima@example.com";

    const verdict: boolean[] = [];
    for (let i = 0; i < 3; i++) {
      withIp(`198.51.100.${i}`);
      verdict.push(await authRateLimited("teste_id", target, limits));
    }


    expect(verdict).toEqual([false, false, true]);
  });

  it("counts different identifiers in separate buckets", async () => {
    const { authRateLimited } = await import("./rate-limit");
    withIp("203.0.113.20");
    const limits = { ip: 100, id: 1, windowSec: 300 };

    expect(await authRateLimited("teste_sep", "a@example.com", limits)).toBe(false);
    expect(await authRateLimited("teste_sep", "b@example.com", limits)).toBe(false);
    expect(await authRateLimited("teste_sep", "a@example.com", limits)).toBe(true);
  });

  it("does not put plaintext email in the counter key", async () => {
    const rl = await import("@/lib/ai/dispatcher/rate-limit");
    const spy = vi.spyOn(rl, "checkRateLimit");
    vi.resetModules();
    const { authRateLimited } = await import("./rate-limit");
    withIp("203.0.113.30");

    await authRateLimited("teste_pii", "cliente@example.com", { ip: 10, id: 10, windowSec: 300 });

    const keys = spy.mock.calls.map((c) => c[0]).join(" ");
    expect(keys).not.toContain("cliente@example.com");
    expect(keys).not.toContain("203.0.113.30");
  });
});

describe("without identifiable IP: the global bucket that caused DoS", () => {
  function withoutAnyIpHeader() {
    vi.mocked(headers).mockResolvedValue({ get: () => null } as never);
  }

  it("does not block by IP when no IP can be determined", async () => {
    const { authRateLimited } = await import("./rate-limit");
    withoutAnyIpHeader();
    const limits = { ip: 3, windowSec: 300 };

    const verdict: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      verdict.push(await authRateLimited("teste_sem_ip", null, limits));
    }

    expect(verdict).toEqual([false, false, false, false, false, false]);
  });

  it("the ACCOUNT cap still applies without IP and blocks brute force", async () => {
    const { authRateLimited } = await import("./rate-limit");
    withoutAnyIpHeader();
    const limits = { ip: 100, id: 2, windowSec: 300 };

    const verdict: boolean[] = [];
    for (let i = 0; i < 3; i++) {
      verdict.push(await authRateLimited("teste_conta", "alvo@example.com", limits));
    }

    expect(verdict).toEqual([false, false, true]);
  });

  it("x-real-ip works when x-forwarded-for is absent: simple Nginx sets only it", async () => {
    const { authRateLimited } = await import("./rate-limit");
    vi.mocked(headers).mockResolvedValue({
      get: (k: string) => (k === "x-real-ip" ? "203.0.113.77" : null),
    } as never);
    const limits = { ip: 2, windowSec: 300 };

    const verdict: boolean[] = [];
    for (let i = 0; i < 3; i++) {
      verdict.push(await authRateLimited("teste_real_ip", null, limits));
    }


    expect(verdict).toEqual([false, false, true]);
  });
});

describe("mfaBloqueadoPorFalhas & registrarFalhaDeMfa", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("blocks after 3 TOTP failures on the same account, even without a cookie and with changing IP", async () => {
    const { mfaBloqueadoPorFalhas: mfaBlockedByFailures, registrarFalhaDeMfa: recordMfaFailure } = await import("./rate-limit");
    const userId = "user-mfa-123";

    for (let i = 0; i < 3; i++) {
      withIp(`198.51.100.${50 + i}`);
      expect(await mfaBlockedByFailures(userId)).toBe(false);
      await recordMfaFailure(userId);
    }

    withIp("198.51.100.99");
    expect(await mfaBlockedByFailures(userId)).toBe(true);
  });
});
