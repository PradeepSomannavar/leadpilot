// @vitest-environment node
import { NextRequest } from "next/server";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.exemplo",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
    NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
  },
}));

import {
  TTL_CURTO_MS,
  esquecerTudo,
  invalidarSessao,
  invalidarUsuario,
  sessaoDosCookies,
} from "@/lib/auth/cache-curto";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const clock = { agora: Date.UTC(2026, 10, 11, 12, 0, 0) };
const EXPIRATION_TOKEN_S = Math.floor(clock.agora / 1000) + 3600;

const state = {
  /** calls to `/auth/v1/user` — the account item 1 of #4326 wants to remove. */
  usuarios: 0,

  admins: 0,

  renovacoes: 0,
  goTrue: "ok" as "ok" | "revogado",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function tokenOfAccess(exp: number): string {
  return `${b64({ alg: "HS256" })}.${b64({ sub: USER_ID, exp })}.assinatura`;
}

function cookieOfSession(): { name: string; value: string } {
  const token = tokenOfAccess(EXPIRATION_TOKEN_S);
  return {
    name: "sb-deskcomm-auth",
    value: `base64-${b64({
      access_token: token,
      refresh_token: "refresh-de-teste",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: EXPIRATION_TOKEN_S,
      user: { id: USER_ID, email: "membro@example.com", user_metadata: {}, app_metadata: {} },
    })}`,
  };
}


function dublarSupabase() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (entry) => {
    const url =
      typeof entry === "string"
        ? entry
        : entry instanceof URL
          ? entry.href
          : (entry as Request).url;
    if (url.includes("/auth/v1/user")) {
      state.usuarios += 1;
      if (state.goTrue === "revogado") {
        return json({ code: 401, msg: "invalid JWT: session revoked" }, 401);
      }
      return json({ id: USER_ID, email: "membro@example.com", user_metadata: {}, app_metadata: {} });
    }
    if (url.includes("/auth/v1/token")) {
      state.renovacoes += 1;
      return json({
        access_token: tokenOfAccess(EXPIRATION_TOKEN_S + 3600),
        refresh_token: "refresh-renovado",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: EXPIRATION_TOKEN_S + 3600,
        user: { id: USER_ID, email: "membro@example.com", user_metadata: {}, app_metadata: {} },
      });
    }
    if (url.includes("/rpc/fn_is_platform_admin")) {
      state.admins += 1;
      return json(true);
    }
    return json({ code: 404, msg: `sem dublê para ${url}` }, 404);
  });
}

async function ask(path: string, cookie: { name: string; value: string } | null = cookieOfSession()) {
  const { proxy } = await import("@/proxy");
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = `${cookie.name}=${cookie.value}`;
  return proxy(new NextRequest(`https://crm.exemplo${path}`, { headers }));
}

beforeEach(() => {
  state.usuarios = 0;
  state.admins = 0;
  state.renovacoes = 0;
  state.goTrue = "ok";
  clock.agora = Date.UTC(2026, 10, 11, 12, 0, 0);
  vi.spyOn(Date, "now").mockImplementation(() => clock.agora);
  esquecerTudo();
  dublarSupabase();
});

afterEach(() => {
  vi.restoreAllMocks();
  esquecerTudo();
});

describe("#4326 item 1 — proxy validates identity once per window", () => {
  it("two requests within the window make ONE trip to /auth/v1/user", async () => {
    const first = await ask("/app/inbox");
    const second = await ask("/app/inbox");

    expect(first.headers.get("x-middleware-next")).toBe("1");
    expect(second.headers.get("x-middleware-next")).toBe("1");
    expect(state.usuarios).toBe(1);
  });

  it("for /api/ the second request from the window also does not return to GoTrue", async () => {

    const first = await ask("/api/v1/conversations/counts");
    const second = await ask("/api/v1/conversations/counts");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(state.usuarios).toBe(1);
  });

  it("an entire navigation — document + 8 shell calls — makes ONE trip to GoTrue", async () => {
    for (let i = 0; i < 9; i += 1) {
      await ask("/api/v1/conversations/counts");
    }
    expect(state.usuarios).toBe(1);
  });

  it("After the window, the proxy validates again", async () => {
    await ask("/app/inbox");
    await ask("/app/inbox");
    expect(state.usuarios).toBe(1);

    clock.agora += TTL_CURTO_MS + 1;
    await ask("/app/inbox");
    expect(state.usuarios).toBe(2);
  });

  it("revoked session does not pass AFTER window", async () => {
    await ask("/app/inbox");
    expect(state.usuarios).toBe(1);


    state.goTrue = "revogado";

    const insideOfWindow = await ask("/app/inbox");
    expect(insideOfWindow.headers.get("x-middleware-next")).toBe("1");
    expect(state.usuarios).toBe(1);


    clock.agora += TTL_CURTO_MS + 1;
    const afterOfWindow = await ask("/app/inbox");
    expect(state.usuarios).toBe(2);
    expect(afterOfWindow.status).toBe(307);
    expect(afterOfWindow.headers.get("location")).toContain("/login");
  });

  it("logout: without session cookie the cache is useless — the request lands in /login", async () => {
    await ask("/app/inbox");
    expect(state.usuarios).toBe(1);


    const afterDoLogout = await ask("/app/inbox", null);

    expect(afterDoLogout.status).toBe(307);
    expect(afterDoLogout.headers.get("location")).toContain("/login");

    expect(state.usuarios).toBe(1);
  });

  it("logout: invalidatingSession of the exit drops the entry even with the cookie re-presented", async () => {
    const cookie = cookieOfSession();
    await ask("/app/inbox", cookie);
    expect(state.usuarios).toBe(1);

    const session = sessaoDosCookies([cookie]);
    expect(session).not.toBeNull();
    invalidarSessao(session!.chave);

    await ask("/app/inbox", cookie);
    expect(state.usuarios).toBe(2);
  });

  it("invalidateUser (log out of all devices, new MFA) drops the entry that the proxy wrote", async () => {
    await ask("/app/inbox");
    expect(state.usuarios).toBe(1);

    invalidarUsuario(USER_ID);

    await ask("/app/inbox");
    expect(state.usuarios).toBe(2);
  });

  it("within the auth-js renewal margin, the proxy does not serve the cache: go back to GoTrue and renew", async () => {
    const exp = EXPIRATION_TOKEN_S * 1000;
    clock.agora = exp - 100_000;
    await ask("/app/inbox");
    expect(state.usuarios).toBe(1);
    expect(state.renovacoes).toBe(0);

    clock.agora = exp - 80_000;
    const insideOfMargem = await ask("/app/inbox");
    expect(insideOfMargem.headers.get("x-middleware-next")).toBe("1");
    expect(state.renovacoes).toBe(1);
    expect(state.usuarios).toBe(2);
  });

  it("AUTHORIZATION continues to be decided by request, even with the identity in cache", async () => {
    const first = await ask("/admin/tenants");
    const second = await ask("/admin/tenants");

    expect(first.headers.get("x-middleware-next")).toBe("1");
    expect(second.headers.get("x-middleware-next")).toBe("1");

    expect(state.usuarios).toBe(1);
    expect(state.admins).toBe(2);
  });
});
