import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  set: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  filtros: [] as Array<[string, string, unknown]>,
  linhas: [] as Array<{ id: string }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (m.jar.has(k) ? { value: m.jar.get(k) } : undefined),
    set: (k: string, v: string, o: unknown) => {
      m.jar.set(k, v);
      m.set(k, v, o);
    },
  }),
}));
vi.mock("@/lib/supabase/cookie-secure", () => ({ cookieSecure: () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        delete: () => q,
        insert: async (v: unknown) => {
          m.insert(v);
          return { error: null };
        },
        update: (v: unknown) => {
          m.update(v);
          return q;
        },
        eq: (c: string, v: unknown) => (m.filtros.push(["eq", c, v]), q),
        gt: (c: string, v: unknown) => (m.filtros.push(["gt", c, v]), q),
        lt: async () => ({ error: null }),
        select: async () => ({ data: m.linhas, error: null }),
      };
      return q;
    },
  }),
}));

import {
  COOKIE_DISPOSITIVO_CONFIAVEL,
  confiarNesteDispositivo,
  reconhecerDispositivoConfiavel,
} from "./dispositivo-confiavel";

const jwtWith = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;

beforeEach(() => {
  vi.clearAllMocks();
  m.jar.clear();
  m.filtros.length = 0;
  m.linhas = [];
});

describe("confiarNesteDispositivo", () => {
  it("database stores HASH; cookie carries token, httpOnly, Lax, for 30 days", async () => {
    await confiarNesteDispositivo("u1", "f1", "Firefox");
    const [name, token, options] = m.set.mock.calls[0]!;
    expect(name).toBe(COOKIE_DISPOSITIVO_CONFIAVEL);
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, maxAge: 30 * 86_400 });
    const row = m.insert.mock.calls[0]![0] as {
      user_id: string;
      factor_id: string;
      token_hash: string;
      expires_at: string;
    };
    expect(row.user_id).toBe("u1");
    expect(row.factor_id).toBe("f1");
    expect(row.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row.token_hash).not.toContain(token);
    const days = (new Date(row.expires_at).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
  });
});

describe("reconhecerDispositivoConfiavel", () => {
  it("without a cookie, neither recognizes nor touches the database", async () => {
    expect(await reconhecerDispositivoConfiavel("u1", "f1", jwtWith({ session_id: "s1" }))).toBe(false);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("binds token session to THIS person trust by hash within the deadline", async () => {
    m.jar.set(COOKIE_DISPOSITIVO_CONFIAVEL, "tok");
    m.linhas = [{ id: "d1" }];
    expect(await reconhecerDispositivoConfiavel("u1", "f1", jwtWith({ session_id: "s1" }))).toBe(true);
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ session_id: "s1" }));
    expect(m.filtros).toEqual(
      expect.arrayContaining([
        ["eq", "token_hash", createHash("sha256").update("tok").digest("hex")],
        ["eq", "user_id", "u1"],
        ["eq", "factor_id", "f1"],
        ["gt", "expires_at", expect.any(String)],
      ]),
    );
  });

  it("no matching row (other person, expired, forgotten): not recognized", async () => {
    m.jar.set(COOKIE_DISPOSITIVO_CONFIAVEL, "tok");
    expect(await reconhecerDispositivoConfiavel("u1", "f1", jwtWith({ session_id: "s1" }))).toBe(false);
  });

  it("a token without session_id is not recognized", async () => {
    m.jar.set(COOKIE_DISPOSITIVO_CONFIAVEL, "tok");
    m.linhas = [{ id: "d1" }];
    expect(await reconhecerDispositivoConfiavel("u1", "f1", jwtWith({ sub: "u1" }))).toBe(false);
    expect(m.update).not.toHaveBeenCalled();
  });
});
