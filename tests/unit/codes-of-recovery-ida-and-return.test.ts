import { createHash, createHmac } from "node:crypto";

import { createClient as createSupabaseJs } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";

type Row = { id: string; user_id: string; code_hash: Buffer; used_at: string | null };

const database = vi.hoisted(() => ({ linhas: [] as Row[], proximoId: 1 }));


function byteaIn(value: unknown): Buffer {

  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text.startsWith("\\x")) {
    const hex = text.slice(2);
    if (!/^([0-9a-fA-F]{2})*$/.test(hex)) throw new Error("22P02 invalid hexadecimal");
    return Buffer.from(hex, "hex");
  }
  const parts: Buffer[] = [];
  for (let i = 0; i < text.length; ) {
    if (text[i] !== "\\") {
      const cp = text.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      parts.push(Buffer.from(ch, "utf8"));
      i += ch.length;
    } else if (text[i + 1] === "\\") {
      parts.push(Buffer.from([0x5c]));
      i += 2;
    } else if (/^[0-3][0-7]{2}$/.test(text.slice(i + 1, i + 4))) {
      parts.push(Buffer.from([parseInt(text.slice(i + 1, i + 4), 8)]));
      i += 4;
    } else {
      throw new Error("22P02 invalid input syntax for type bytea");
    }
  }
  return Buffer.concat(parts);
}


async function postgrest(entry: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(entry));
  const metodo = (init?.method ?? "GET").toUpperCase();

  if (!url.pathname.endsWith("/user_recovery_codes")) return new Response(null, { status: 204 });
  const filters = [...url.searchParams.entries()].filter(([k]) => !["select", "limit"].includes(k));
  const home = (l: Row) =>
    filters.every(([col, f]) => {
      if (f === "is.null") return l[col as keyof Row] === null;
      const v = f.replace(/^eq\./, "");
      if (col === "code_hash") return byteaIn(v).equals(l.code_hash);
      return String(l[col as keyof Row]) === v;
    });
  try {
    if (metodo === "POST") {
      const body = JSON.parse(String(init?.body)) as Array<{ user_id: string; code_hash: unknown }>;
      for (const r of [body].flat()) {
        database.linhas.push({ id: `rc-${database.proximoId++}`, user_id: r.user_id, code_hash: byteaIn(r.code_hash), used_at: null });
      }
      return new Response(null, { status: 201 });
    }
    if (metodo === "DELETE") {
      database.linhas = database.linhas.filter((l) => !home(l));
      return new Response(null, { status: 204 });
    }
    if (metodo === "PATCH") {
      const change = JSON.parse(String(init?.body)) as { used_at: string };
      for (const l of database.linhas.filter(home)) l.used_at = change.used_at;
      return new Response(null, { status: 204 });
    }
    const achadas = database.linhas.filter(home).map((l) => ({ id: l.id, used_at: l.used_at }));
    return new Response(JSON.stringify(achadas), { status: 200, headers: { "content-type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ code: "22P02", message: (err as Error).message }), { status: 400 });
  }
}

const customer = createSupabaseJs("http://banco.teste", "chave-de-servico", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: postgrest as typeof fetch },
});

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: () => null })) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: () => true }));
vi.mock("@/lib/auth/server", () => ({ sessionAal: async () => "aal2" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => customer.from(t),
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [{ id: "eu", email: "eu@exemplo.com" }] }, error: null }),
        mfa: { listFactors: async () => ({ data: { factors: [] }, error: null }), deleteFactor: async () => ({ error: null }) },
      },
    },
  }),
}));

import { regenerateRecoveryCodes } from "@/app/actions/settings/regenerateRecoveryCodes";
import { useRecoveryCode as consumirCodigo } from "@/app/actions/auth/useRecoveryCode";

const use = (code: string) => consumirCodigo({ email: "eu@exemplo.com", code });
const entered = () => vi.mocked(redirect).mock.calls.some(([u]) => String(u).startsWith("/login?recovery_used=1"));

async function issue(): Promise<string[]> {
  const r = await regenerateRecoveryCodes();
  if (!r.ok) throw new Error(`regenerar recusou: ${r.error}`);
  return r.recovery_codes;
}

beforeEach(() => {
  vi.stubEnv("INTERNAL_SECRET", "segredo-da-instalacao");
  database.linhas = [];
  vi.mocked(redirect).mockClear();
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: "eu" } }, error: null }),
      mfa: { listFactors: async () => ({ data: { totp: [{ id: "f1", status: "verified" }] }, error: null }) },
    },
  } as never);
});

describe("recovery code: generate and use", () => {
  it.each([
    ["como foi mostrado", (c: string) => c],
    ["em minúsculas", (c: string) => c.toLowerCase()],
    ["com hífen no meio", (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`],
    ["com espaços", (c: string) => ` ${c.slice(0, 4)} ${c.slice(4)} `],
  ])("the code entered %s enters once, and the second time is rejected", async (name, type) => {
    const codes = await issue();
    expect(database.linhas).toHaveLength(10);

    expect(await use(type(codes[3]!))).toBeUndefined();
    expect(entered()).toBe(true);
    expect(database.linhas.filter((l) => l.used_at !== null)).toHaveLength(1);

    vi.mocked(redirect).mockClear();
    expect(await use(type(codes[3]!))).toEqual({ ok: false, error: "invalid_or_used" });
    expect(entered()).toBe(false);
  });

  it("a code that has not been issued is refused", async () => {
    const codes = await issue();
    const invented = codes[0] === "ABCDEFGH" ? "HGFEDCBA" : "ABCDEFGH";
    expect(await use(invented)).toEqual({ ok: false, error: "invalid_or_used" });
    expect(entered()).toBe(false);
    expect(database.linhas.every((l) => l.used_at === null)).toBe(true);
  });

  it.each([
    ["o texto JSON do Buffer (o que a versão anterior gravava)", (c: string) => Buffer.from(JSON.stringify(createHash("sha256").update(c).digest()), "utf8")],
    ["o sha256 cru do código", (c: string) => createHash("sha256").update(c).digest()],
    ["o sha256 com o prefixo, sem o segredo", (c: string) => createHash("sha256").update(`recovery-code:v2:${c}`).digest()],
    ["o HMAC com outro segredo", (c: string) => createHmac("sha256", "outro-segredo").update(`recovery-code:v2:${c}`).digest()],
  ])("code written in the old way — %s — continues to be refused", async (name, shapeOld) => {
    const codeLocal = "KQ7MXP3T";
    database.linhas.push({ id: "antiga", user_id: "eu", code_hash: shapeOld(codeLocal), used_at: null });
    expect(await use(codeLocal)).toEqual({ ok: false, error: "invalid_or_used" });
    expect(entered()).toBe(false);
    expect(database.linhas[0]!.used_at).toBeNull();
  });

  it("without the installation secret, regenerate refuses without recording anything", async () => {
    vi.stubEnv("INTERNAL_SECRET", "");
    await expect(regenerateRecoveryCodes()).rejects.toThrow(/INTERNAL_SECRET/);
    expect(database.linhas).toHaveLength(0);
  });
});
