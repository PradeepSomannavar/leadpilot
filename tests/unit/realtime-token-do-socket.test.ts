import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function onlyCode(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
}

const SOURCE = onlyCode(readFileSync("lib/supabase/browser.ts", "utf8"));

describe("o token que o socket do Realtime usa", () => {
  it("the callback remains the renewal source and bootstrap uses the same source", () => {
    expect(SOURCE, "a callback `accessToken` do realtime sumiu do client").toMatch(
      /realtime:\s*\{\s*accessToken:/,
    );
    expect(SOURCE).toMatch(/const token = await tokenDoRealtime\(\)/);
    expect(SOURCE).toMatch(/await createClient\(\)\.realtime\.setAuth\(token\)/);
  });

  it("channel hook DOES NOT authenticate on its own — single source", () => {


    const hook = onlyCode(readFileSync("hooks/realtime/useRealtimeChannel.ts", "utf8"));
    expect(hook, "o hook voltou a chamar setAuth").not.toMatch(/\.setAuth\(/);
    expect(hook, "o hook voltou a buscar token por conta própria").not.toMatch(
      /realtime-token/,
    );
  });
});

describe("a callback do token", () => {


  let createClient: () => unknown;
  let reset_Token_Do_Realtime: () => void;


  async function callbackInstalled(): Promise<() => Promise<string | null>> {
    const mod = await import("@supabase/ssr");
    const spy = vi.mocked(mod.createBrowserClient);
    createClient();
    const opts = spy.mock.calls.at(-1)?.[2] as
      | { realtime?: { accessToken?: () => Promise<string | null> } }
      | undefined;
    const cb = opts?.realtime?.accessToken;
    if (!cb) throw new Error("nenhuma callback `accessToken` foi instalada no realtime");
    return cb;
  }

  beforeEach(async () => {
    vi.resetModules();
    vi.doMock("@supabase/ssr", () => ({
      createBrowserClient: vi.fn(() => ({ realtime: { setAuth: vi.fn(async () => {}) } })),
    }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-de-teste");
    const browser = await import("@/lib/supabase/browser");
    createClient = browser.createClient;
    reset_Token_Do_Realtime = browser.__resetTokenDoRealtime;
    reset_Token_Do_Realtime();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("@supabase/ssr");
  });

  it("returns the session token — NEVER the anon key", async () => {


    const cb = await callbackInstalled();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: { access_token: "jwt-do-usuario", expires_at: null } }),
      }),
    );
    await expect(cb()).resolves.toBe("jwt-do-usuario");
  });

  it("401 refusal without anonymous token, and the NEXT attempt redoes the request", async () => {
    const cb = await callbackInstalled();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    await expect(cb()).rejects.toThrow("Real-time token unavailable");

    const good = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-depois", expires_at: null } }),
    });
    vi.stubGlobal("fetch", good);
    await expect(cb()).resolves.toBe("jwt-depois");
    expect(good).toHaveBeenCalledTimes(1);
  });

  it("200 without a token is also not a success", async () => {


    const cb = await callbackInstalled();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: {} }) }));
    await expect(cb()).rejects.toThrow("Real-time token unavailable");
  });

  it("N channels subscribing together make ONE request", async () => {
    const cb = await callbackInstalled();
    const spy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-1", expires_at: null } }),
    });
    vi.stubGlobal("fetch", spy);
    await Promise.all([cb(), cb(), cb()]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("token with deadline is reused; token close to expiry is renewed", async () => {
    const cb = await callbackInstalled();
    const fromHereOneHour = Math.floor(Date.now() / 1000) + 3600;
    const first = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-longo", expires_at: fromHereOneHour } }),
    });
    vi.stubGlobal("fetch", first);
    await cb();
    await cb();
    expect(first, "token válido deveria vir do cache").toHaveBeenCalledTimes(1);


    reset_Token_Do_Realtime();
    const alreadyExpiring = Math.floor(Date.now() / 1000) + 10;
    const second = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-curto", expires_at: alreadyExpiring } }),
    });
    vi.stubGlobal("fetch", second);
    await cb();
    await cb();
    expect(second, "token perto de vencer deveria ser renovado").toHaveBeenCalledTimes(2);
  });
  it("previous context response does not feed cache or new bootstrap", async () => {
    const browser = await import("@/lib/supabase/browser");
    let resolveOld!: (value: unknown) => void;
    const fetcher = vi.fn().mockReturnValueOnce(new Promise(r => { resolveOld = r; })).mockResolvedValue({ok:true,json:async()=>({data:{access_token:"novo",expires_at:Math.floor(Date.now()/1000)+3600}})});
    vi.stubGlobal("fetch",fetcher);
    const old = browser.prepareRealtimeAuthentication();
    browser.resetRealtimeAuthentication();
    const fresh = browser.prepareRealtimeAuthentication();
    resolveOld({ok:true,json:async()=>({data:{access_token:"antigo",expires_at:Math.floor(Date.now()/1000)+3600}})});
    await expect(old).rejects.toThrow();await expect(fresh).resolves.toBeUndefined();
    const cb=await callbackInstalled();await expect(cb()).resolves.toBe("novo");
  });

});
