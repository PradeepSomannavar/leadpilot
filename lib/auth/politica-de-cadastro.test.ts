import { beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  esquecerModoDeCadastro,
  gravarModoDeCadastro,
  invalidarModoDeCadastro,
  modoDeCadastro,
} from "@/lib/auth/politica-de-cadastro";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));


vi.mock("@/lib/env", () => ({ env: { SIGNUP_MODE: "" } }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

type Response = { data: unknown; error: { code?: string; message: string } | null };


let trips = 0;

function databaseThat(...responses: Response[]) {
  trips = 0;
  const maybeSingle = vi.fn(async () => {
    const r = responses[Math.min(trips, responses.length - 1)]!;
    trips += 1;
    return r;
  });
  const upsert = vi.fn(async () => ({ error: null }));
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => ({
      select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle }) }) }),
      upsert,
    }),
  } as never);
  return { upsert };
}

const ok = (mode: string | null): Response => ({
  data: mode === null ? null : { signup_mode: mode },
  error: null,
});
const failure = (code: string): Response => ({ data: null, error: { code, message: code } });

function declareInEnv(value: string) {
  (env as unknown as { SIGNUP_MODE: string }).SIGNUP_MODE = value;
}

beforeEach(() => {
  vi.clearAllMocks();
  esquecerModoDeCadastro();
  declareInEnv("");
});

describe("modoDeCadastro", () => {
  it("without a table row, uses aberto (pre-0233 behavior)", async () => {
    databaseThat(ok(null));
    await expect(modoDeCadastro()).resolves.toBe("aberto");
  });

  it("reads stored so_convite", async () => {
    databaseThat(ok("so_convite"));
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
  });

  it("reads com_aprovacao (migration 0383), sticky across a database hiccup", async () => {


    databaseThat(ok("com_aprovacao"), failure("57P01"));
    await expect(modoDeCadastro()).resolves.toBe("com_aprovacao");
    invalidarModoDeCadastro();
    await expect(modoDeCadastro()).resolves.toBe("com_aprovacao");
  });

  it("missing table (42P01) means aberto: missing migration does not close signup", async () => {
    databaseThat(failure("42P01"));
    await expect(modoDeCadastro()).resolves.toBe("aberto");
  });

  it("a CLOSED installation remains closed when the database stops responding", async () => {
    databaseThat(ok("so_convite"), failure("57P01"));
    await expect(modoDeCadastro()).resolves.toBe("so_convite");

    invalidarModoDeCadastro();
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
    expect(trips).toBe(2);
  });

  it("out-of-vocabulary values do not accidentally become aberto", async () => {


    databaseThat(ok("so_convite"), ok("qualquer_coisa"));
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
    invalidarModoDeCadastro();
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
  });

  it("memoizes: two consecutive reads query the database once", async () => {
    databaseThat(ok("so_convite"));
    await modoDeCadastro();
    await modoDeCadastro();
    expect(trips).toBe(1);
  });

  it("invalidation forces the next read to query the database", async () => {
    databaseThat(ok("aberto"), ok("so_convite"));
    await expect(modoDeCadastro()).resolves.toBe("aberto");
    invalidarModoDeCadastro();
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
    expect(trips).toBe(2);
  });

  it("never throws: called while rendering /signup", async () => {
    vi.mocked(createAdminClient).mockImplementation(() => {
      throw new Error("sem conexão");
    });
    await expect(modoDeCadastro()).resolves.toBe("aberto");
  });
});

describe("SIGNUP_MODE — environment-declared floor", () => {
  it("without a database row, the declared floor applies", async () => {
    declareInEnv("so_convite");
    databaseThat(ok(null));
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
  });

  it("silent database with no memory (fresh app start) remains closed", async () => {
    declareInEnv("so_convite");
    databaseThat(failure("57P01"));
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
  });

  it("DATABASE OVERRIDES environment: aberto row beats so_convite floor", async () => {
    declareInEnv("so_convite");
    databaseThat(ok("aberto"));
    await expect(modoDeCadastro()).resolves.toBe("aberto");
  });

  it("an unrecognized value does NOT accidentally close the installation", async () => {
    declareInEnv("aberot");
    databaseThat(ok(null));
    await expect(modoDeCadastro()).resolves.toBe("aberto");
  });

  it("empty means product default: an undeclared installation stays open", async () => {
    databaseThat(ok(null));
    await expect(modoDeCadastro()).resolves.toBe("aberto");
  });
});

describe("gravarModoDeCadastro", () => {
  it("writes and invalidates memo so the next read sees the new value", async () => {
    const { upsert } = databaseThat(ok("aberto"), ok("so_convite"));
    await expect(modoDeCadastro()).resolves.toBe("aberto");

    await expect(gravarModoDeCadastro("so_convite", "u1")).resolves.toBe(true);
    expect(upsert).toHaveBeenCalledWith(
      { id: 1, signup_mode: "so_convite", updated_by: "u1" },
      { onConflict: "id" },
    );
    await expect(modoDeCadastro()).resolves.toBe("so_convite");
  });

  it("returns false on database refusal so callers display it", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      from: () => ({ upsert: async () => ({ error: { code: "42501", message: "denied" } }) }),
    } as never);
    await expect(gravarModoDeCadastro("so_convite", "u1")).resolves.toBe(false);
  });

  it("does not throw when the connection explodes", async () => {
    vi.mocked(createAdminClient).mockImplementation(() => {
      throw new Error("sem conexão");
    });
    await expect(gravarModoDeCadastro("aberto", "u1")).resolves.toBe(false);
  });
});
