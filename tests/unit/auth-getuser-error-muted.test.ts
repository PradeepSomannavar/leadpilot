import { beforeEach, describe, expect, it, vi } from "vitest";

interface AnswerGetUser {
  data: { user: unknown };
  error: { name?: string; message: string; status?: number; code?: string } | null;
}

const answer: { atual: AnswerGetUser } = {
  atual: { data: { user: null }, error: null },
};

const errors: { msg: string; ctx: unknown }[] = [];

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/logger", () => ({
  logger: {
    error: (msg: string, ctx: unknown) => errors.push({ msg, ctx }),
    warn: () => {},
    info: () => {},
    debug: () => {},
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => answer.atual },
    from: () => {
      throw new Error("não deveria consultar tabela sem usuário");
    },
  }),
}));

const { loadAuthUser, isMissingSession: isSessionAusente } = await import("@/lib/auth/server");

beforeEach(() => {
  errors.length = 0;
  answer.atual = { data: { user: null }, error: null };
});

describe("loadAuthUser — getUser error leaves trace", () => {
  it("GoTrue REGISTRA transient failure, with class and code", async () => {
    answer.atual = {
      data: { user: null },
      error: {
        name: "AuthRetryableFetchError",
        code: "over_request_rate_limit",
        message: "fetch failed",
        status: 503,
      },
    };

    expect(await loadAuthUser()).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0]!.msg).toMatch(/getUser falhou/);
    expect(errors[0]!.ctx).toMatchObject({
      name: "AuthRetryableFetchError",
      code: "over_request_rate_limit",
      status: 503,
      message: "fetch failed",
    });
  });

  it("visitor WITHOUT SESSION records nothing — this is the normal state, not an incident", async () => {
    answer.atual = {
      data: { user: null },
      error: { name: "AuthSessionMissingError", message: "Auth session missing!", status: 400 },
    };

    expect(await loadAuthUser()).toBeNull();
    expect(
      errors,
      "deslogado é o caminho normal de /app/*: logar como erro afoga a linha diagnóstica em tráfego anônimo",
    ).toEqual([]);
  });

  it("no error, it doesn't register either", async () => {
    answer.atual = { data: { user: null }, error: null };

    expect(await loadAuthUser()).toBeNull();
    expect(errors).toEqual([]);
  });
});

describe("ehSessaoAusente — o predicado, isolado", () => {
  it("recognizes missing session by name", () => {
    expect(isSessionAusente({ name: "AuthSessionMissingError" })).toBe(true);
  });

  it("does not accept network or token errors", () => {
    expect(isSessionAusente({ name: "AuthRetryableFetchError" })).toBe(false);
    expect(isSessionAusente({ name: "AuthApiError" })).toBe(false);
  });

  it("tolerates absence of error without throwing", () => {
    expect(isSessionAusente(null)).toBe(false);
    expect(isSessionAusente(undefined)).toBe(false);
    expect(isSessionAusente({})).toBe(false);
  });
});
