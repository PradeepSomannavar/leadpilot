import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  comCacheCurto,
  esquecerTudo,
  etiquetaDeOrg,
  etiquetaDeSessao,
  etiquetaDeUsuario,
  invalidarOrg,
  invalidarSessao,
  invalidarUsuario,
  sessaoDosCookies,
  tamanhoDoCacheCurto,
  TTL_CURTO_MS,
} from "./cache-curto";

const clock = { agora: Date.UTC(2026, 9, 29, 12, 0, 0) };

beforeEach(() => {
  esquecerTudo();
  clock.agora = Date.UTC(2026, 9, 29, 12, 0, 0);
  vi.spyOn(Date, "now").mockImplementation(() => clock.agora);
});

afterEach(() => {
  vi.restoreAllMocks();
  esquecerTudo();
});

describe("comCacheCurto — reuse between requests with a time cap", () => {
  it("two reads within the same window load ONCE", async () => {
    const load = vi.fn(async () => ({ papel: "admin" }));

    await comCacheCurto({ chave: "permissoes:u1", carregar: load });
    const second = await comCacheCurto({ chave: "permissoes:u1", carregar: load });

    expect(load).toHaveBeenCalledTimes(1);
    expect(second).toEqual({ papel: "admin" });
  });

  it("different keys do not mix", async () => {
    const load = vi.fn(async () => ({ papel: "admin" }));
    await comCacheCurto({ chave: "permissoes:u1", carregar: load });
    await comCacheCurto({ chave: "permissoes:u2", carregar: load });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("rereads after TTL (30 s)", async () => {
    const load = vi.fn(async () => "papel-admin");
    await comCacheCurto({ chave: "permissoes:u1", carregar: load });

    clock.agora += TTL_CURTO_MS - 1;
    await comCacheCurto({ chave: "permissoes:u1", carregar: load });
    expect(load).toHaveBeenCalledTimes(1);

    clock.agora += 2;
    await comCacheCurto({ chave: "permissoes:u1", carregar: load });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("ate (token expiration) shortens TTL; past expiration disables cache", async () => {
    const load = vi.fn(async () => "sessao");
    const tokenExpiresAt = clock.agora + 10_000;



    await comCacheCurto({ chave: "sessao:abc", ate: tokenExpiresAt, carregar: load });
    clock.agora += 6_000;
    await comCacheCurto({ chave: "sessao:abc", ate: tokenExpiresAt, carregar: load });
    expect(load).toHaveBeenCalledTimes(2);


    await comCacheCurto({ chave: "sessao:morta", ate: clock.agora - 1, carregar: load });
    await comCacheCurto({ chave: "sessao:morta", ate: clock.agora - 1, carregar: load });
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("guardar controls admission: POSITIVE platform authority remains excluded", async () => {
    const admin = vi.fn(async () => ({ plataforma: true }));
    const common = vi.fn(async () => ({ plataforma: false }));
    const storeItem = (v: { plataforma: boolean }) => !v.plataforma;

    await comCacheCurto({ chave: "permissoes:a", guardar: storeItem, carregar: admin });
    await comCacheCurto({ chave: "permissoes:a", guardar: storeItem, carregar: admin });


    expect(admin).toHaveBeenCalledTimes(2);

    await comCacheCurto({ chave: "permissoes:c", guardar: storeItem, carregar: common });
    await comCacheCurto({ chave: "permissoes:c", guardar: storeItem, carregar: common });

    expect(common).toHaveBeenCalledTimes(1);
  });

  it("returns a COPY: editing the result does not contaminate the next request", async () => {
    const original = { memberships: [{ organization_id: "o1", role: "agent" }] };
    const first = await comCacheCurto<{ memberships: { role: string }[] }>({
      chave: "permissoes:u1",
      carregar: async () => original,
    });
    first.memberships[0]!.role = "admin";

    const secondValue = await comCacheCurto<{ memberships: { role: string }[] }>({
      chave: "permissoes:u1",
      carregar: async () => original,
    });
    expect(secondValue.memberships[0]!.role).toBe("agent");
  });
});

describe("invalidation removes only what must be removed", () => {
  it("invalidarUsuario clears person permissions, role and support tracking", async () => {
    const perms = vi.fn(async () => "perms");
    const role = vi.fn(async () => "papel");
    const support = vi.fn(async () => "suporte");
    const foreign = vi.fn(async () => "outro");

    const loadAll = async () => {
      await comCacheCurto({ chave: "permissoes:u1", etiquetas: [etiquetaDeUsuario("u1")], carregar: perms });
      await comCacheCurto({
        chave: "papel:u1:o1",
        etiquetas: [etiquetaDeUsuario("u1"), etiquetaDeOrg("o1")],
        carregar: role,
      });
      await comCacheCurto({ chave: "suporte:u1:s1", etiquetas: [etiquetaDeUsuario("u1")], carregar: support });
      await comCacheCurto({ chave: "permissoes:u2", etiquetas: [etiquetaDeUsuario("u2")], carregar: foreign });
    };

    await loadAll();
    await loadAll();
    expect([perms, role, support, foreign].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);

    invalidarUsuario("u1");
    expect(tamanhoDoCacheCurto()).toBe(1);

    await loadAll();
    expect([perms, role, support, foreign].map((f) => f.mock.calls.length)).toEqual([2, 2, 2, 1]);
  });

  it("invalidarOrg clears snapshots for ALL company members", async () => {
    const load = vi.fn(async () => "snapshot");

    const member = (userId: string) =>
      comCacheCurto({
        chave: `permissoes:${userId}`,
        etiquetas: [etiquetaDeUsuario(userId)],


        etiquetasDoValor: () => [etiquetaDeOrg("o1")],
        carregar: load,
      });

    await member("u1");
    await member("u2");
    await member("u2");
    expect(load).toHaveBeenCalledTimes(2);

    invalidarOrg("o1");
    await member("u1");
    await member("u2");
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("invalidarSessao clears only the session, not permissions", async () => {
    const session = vi.fn(async () => "usuario-validado");
    const perms = vi.fn(async () => "perms");

    await comCacheCurto({ chave: "sessao:abc", etiquetas: [etiquetaDeSessao("abc")], carregar: session });
    await comCacheCurto({ chave: "permissoes:u1", etiquetas: [etiquetaDeUsuario("u1")], carregar: perms });

    invalidarSessao("abc");

    await comCacheCurto({ chave: "sessao:abc", etiquetas: [etiquetaDeSessao("abc")], carregar: session });
    await comCacheCurto({ chave: "permissoes:u1", etiquetas: [etiquetaDeUsuario("u1")], carregar: perms });
    expect(session).toHaveBeenCalledTimes(2);
    expect(perms).toHaveBeenCalledTimes(1);
  });

  it("invalidating nonexistent entries breaks nothing (idempotent)", () => {
    expect(() => {
      invalidarUsuario("nunca-visto");
      invalidarOrg("nunca-vista");
      invalidarSessao("nunca-vista");
    }).not.toThrow();
  });
});

describe("cache failures always use the existing path", () => {
  it("LOAD errors are not cached and propagate to the caller", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("auth_permissions_unavailable: boom"))
      .mockResolvedValueOnce("ok");

    await expect(comCacheCurto({ chave: "permissoes:u1", carregar: load })).rejects.toThrow(
      /auth_permissions_unavailable/,
    );

    await expect(comCacheCurto({ chave: "permissoes:u1", carregar: load })).resolves.toBe("ok");
    expect(load).toHaveBeenCalledTimes(2);
    expect(tamanhoDoCacheCurto()).toBe(1);
  });

  it("an unusable cache (failed clone) loads directly without throwing", async () => {
    vi.spyOn(globalThis, "structuredClone").mockImplementation(() => {
      throw new Error("DataCloneError");
    });
    const load = vi.fn(async () => "valor");

    await expect(
      comCacheCurto({ chave: "permissoes:u1", etiquetas: [etiquetaDeUsuario("u1")], carregar: load }),
    ).resolves.toBe("valor");
    await expect(comCacheCurto({ chave: "permissoes:u1", carregar: load })).resolves.toBe("valor");

    expect(load).toHaveBeenCalledTimes(2);
  });

  it("ttlMs 0 disables cache without changing results", async () => {
    const load = vi.fn(async () => "valor");
    await comCacheCurto({ chave: "k", ttlMs: 0, carregar: load });
    await comCacheCurto({ chave: "k", ttlMs: 0, carregar: load });
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("sessaoDosCookies — cache identity, never authorization", () => {
  const exp = Math.floor(Date.UTC(2026, 9, 29, 13, 0, 0) / 1000);

  function jwt(load: Record<string, unknown>): string {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    return `${b64({ alg: "HS256" })}.${b64(load)}.assinatura`;
  }

  function cookie(options: { exp?: number; bruto?: string } = {}) {
    const session = { access_token: jwt({ sub: "u1", exp: options.exp ?? exp }), expires_at: exp };
    return {
      name: "sb-exemplo-auth",
      value: options.bruto ?? `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
    };
  }

  it("reads JWT expiration inside the cookie as the session-cache cap", () => {
    const session = sessaoDosCookies([cookie()]);
    expect(session).not.toBeNull();
    expect(session!.expiraEm).toBe(exp * 1000);
    expect(session!.chave).toMatch(/^[0-9a-f]{32}$/);
  });

  it("rotating the token changes the key", () => {
    const one = sessaoDosCookies([cookie({ exp: exp })]);
    const other = sessaoDosCookies([cookie({ exp: exp + 1 })]);
    expect(one!.chave).not.toBe(other!.chave);
  });

  it("without a session cookie, returns null (direct path as before #3696)", () => {
    expect(sessaoDosCookies([])).toBeNull();
    expect(sessaoDosCookies([{ name: "active_org", value: "o1" }])).toBeNull();
    expect(sessaoDosCookies([{ name: "sb-exemplo-auth-code-verifier", value: "x" }])).toBeNull();
  });

  it("unreadable values return null, never an exception", () => {
    expect(sessaoDosCookies([{ name: "sb-exemplo-auth", value: "base64-%%%lixo" }])).toBeNull();
    expect(sessaoDosCookies([{ name: "sb-exemplo-auth", value: "{nao-e-json" }])).toBeNull();
  });

  it("a readable session without JWT exp returns key and null expiration; caller decides", () => {
    const session = sessaoDosCookies([
      {
        name: "sb-exemplo-auth",
        value: `base64-${Buffer.from(JSON.stringify({ access_token: jwt({ sub: "u1" }) })).toString("base64url")}`,
      },
    ]);
    expect(session?.chave).toMatch(/^[0-9a-f]{32}$/);
    expect(session?.expiraEm).toBeNull();
  });

  it("chunked cookies are read in name order", () => {
    const integer = cookie();
    const text = integer.value;
    const middle = Math.floor(text.length / 2);
    const chunked = sessaoDosCookies([
      { name: "sb-exemplo-auth.1", value: text.slice(middle) },
      { name: "sb-exemplo-auth", value: text.slice(0, middle) },
    ]);
    expect(chunked).not.toBeNull();
    expect(chunked!.expiraEm).toBe(exp * 1000);


    expect(chunked!.chave).not.toBe(sessaoDosCookies([integer])!.chave);
  });
});

describe("invalidation reaches the real reader", () => {
  it("ROUTE invalidation clears PAGE storage (two module instances)", async () => {
    vi.resetModules();
    const page = await import("./cache-curto");
    vi.resetModules();
    const route = await import("./cache-curto");
    expect(route).not.toBe(page);

    const load = vi.fn(async () => ({ interface: "velha" }));
    const read = () =>
      page.comCacheCurto({ chave: "permissoes:u1", etiquetas: [page.etiquetaDeUsuario("u1")], carregar: load });

    await read();
    route.invalidarUsuario("u1");
    await read();

    expect(load).toHaveBeenCalledTimes(2);
  });

  it("an in-flight load during a write does not reinstall the old value", async () => {
    let release!: (v: string) => void;
    const slow = vi.fn(() => new Promise<string>((r) => (release = r)));
    const inFlight = comCacheCurto({ chave: "permissoes:u1", etiquetas: [etiquetaDeUsuario("u1")], carregar: slow });


    invalidarUsuario("u1");
    invalidarUsuario("u1");
    release("pre-escrita");
    expect(await inFlight).toBe("pre-escrita");

    const fresh = vi.fn(async () => "pos-escrita");
    expect(
      await comCacheCurto({ chave: "permissoes:u1", etiquetas: [etiquetaDeUsuario("u1")], carregar: fresh }),
    ).toBe("pos-escrita");
    expect(fresh).toHaveBeenCalledTimes(1);
  });
});
