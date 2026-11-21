import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function soCodigo(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
}

const FONTE = soCodigo(readFileSync("lib/supabase/browser.ts", "utf8"));

describe("o token que o socket do Realtime usa", () => {
  it("a callback permanece fonte da renovação e o bootstrap usa a mesma fonte", () => {
    expect(FONTE, "a callback `accessToken` do realtime sumiu do client").toMatch(
      /realtime:\s*\{\s*accessToken:/,
    );
    expect(FONTE).toMatch(/const token = await tokenDoRealtime\(\)/);
    expect(FONTE).toMatch(/await createClient\(\)\.realtime\.setAuth\(token\)/);
  });

  it("o hook do canal NÃO autentica por conta própria — fonte única", () => {
    // Duas fontes de token foi exatamente o defeito. Se o hook voltar a chamar
    // setAuth, a que vence é a callback e a outra vira mentira no código.
    const hook = soCodigo(readFileSync("hooks/realtime/useRealtimeChannel.ts", "utf8"));
    expect(hook, "o hook voltou a chamar setAuth").not.toMatch(/\.setAuth\(/);
    expect(hook, "o hook voltou a buscar token por conta própria").not.toMatch(
      /realtime-token/,
    );
  });
});

describe("a callback do token", () => {
  // A callback é módulo-global de propósito (o cache tem de valer para todos os
  // canais do socket). O reset existe para os casos não vazarem um no outro.
  let createClient: () => unknown;
  let __resetTokenDoRealtime: () => void;

  /** Extrai a callback que foi passada ao createBrowserClient. */
  async function callbackInstalada(): Promise<() => Promise<string | null>> {
    const mod = await import("@supabase/ssr");
    const espiao = vi.mocked(mod.createBrowserClient);
    createClient();
    const opts = espiao.mock.calls.at(-1)?.[2] as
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
    __resetTokenDoRealtime = browser.__resetTokenDoRealtime;
    __resetTokenDoRealtime();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("@supabase/ssr");
  });

  it("devolve o token da sessão — NUNCA a anon key", async () => {
    // O coração do defeito: a callback padrão devolvia a anon key em vez de
    // falhar, e a anon key assina com sucesso e não recebe nada.
    const cb = await callbackInstalada();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: { access_token: "jwt-do-usuario", expires_at: null } }),
      }),
    );
    await expect(cb()).resolves.toBe("jwt-do-usuario");
  });

  it("401 recusa sem token anônimo, e a PRÓXIMA tentativa refaz a requisição", async () => {
    const cb = await callbackInstalada();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    await expect(cb()).rejects.toThrow("Real-time token unavailable");

    const bom = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-depois", expires_at: null } }),
    });
    vi.stubGlobal("fetch", bom);
    await expect(cb()).resolves.toBe("jwt-depois");
    expect(bom).toHaveBeenCalledTimes(1);
  });

  it("200 sem token também não é sucesso", async () => {
    // O caminho mais traiçoeiro: `res.ok` é verdadeiro, nada falha, e mesmo
    // assim não há token. Guardar isto é guardar sucesso parcial.
    const cb = await callbackInstalada();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: {} }) }));
    await expect(cb()).rejects.toThrow("Real-time token unavailable");
  });

  it("N canais assinando juntos fazem UMA requisição", async () => {
    const cb = await callbackInstalada();
    const espiao = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-1", expires_at: null } }),
    });
    vi.stubGlobal("fetch", espiao);
    await Promise.all([cb(), cb(), cb()]);
    expect(espiao).toHaveBeenCalledTimes(1);
  });

  it("token com prazo é reusado; token perto de vencer é renovado", async () => {
    const cb = await callbackInstalada();
    const daquiAUmaHora = Math.floor(Date.now() / 1000) + 3600;
    const primeiro = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-longo", expires_at: daquiAUmaHora } }),
    });
    vi.stubGlobal("fetch", primeiro);
    await cb();
    await cb();
    expect(primeiro, "token válido deveria vir do cache").toHaveBeenCalledTimes(1);

    // Agora um que vence em 10s: dentro da margem de renovação.
    __resetTokenDoRealtime();
    const jaVencendo = Math.floor(Date.now() / 1000) + 10;
    const segundo = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { access_token: "jwt-curto", expires_at: jaVencendo } }),
    });
    vi.stubGlobal("fetch", segundo);
    await cb();
    await cb();
    expect(segundo, "token perto de vencer deveria ser renovado").toHaveBeenCalledTimes(2);
  });
  it("resposta de contexto anterior não alimenta cache nem bootstrap novo", async () => {
    const browser = await import("@/lib/supabase/browser");
    let resolveOld!: (value: unknown) => void;
    const fetcher = vi.fn().mockReturnValueOnce(new Promise(r => { resolveOld = r; })).mockResolvedValue({ok:true,json:async()=>({data:{access_token:"novo",expires_at:Math.floor(Date.now()/1000)+3600}})});
    vi.stubGlobal("fetch",fetcher);
    const old = browser.prepareRealtimeAuthentication();
    browser.resetRealtimeAuthentication();
    const fresh = browser.prepareRealtimeAuthentication();
    resolveOld({ok:true,json:async()=>({data:{access_token:"antigo",expires_at:Math.floor(Date.now()/1000)+3600}})});
    await expect(old).rejects.toThrow();await expect(fresh).resolves.toBeUndefined();
    const cb=await callbackInstalada();await expect(cb()).resolves.toBe("novo");
  });

});
