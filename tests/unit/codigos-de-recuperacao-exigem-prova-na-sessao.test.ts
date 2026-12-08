import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";

const state = vi.hoisted(() => ({
  nivel: "aal1" as "aal1" | "aal2" | null,
  fatores: [] as Array<{ id: string; factor_type: string; status: string }>,
  escritas: [] as string[],
  provedor: [] as string[],
  servico: true,
  listaFalha: false,
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: () => null })) }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: vi.fn(async () => ({ nome: "Branding" })) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: () => state.servico }));

const table = (who: string) => () => ({
  delete: () => ({ eq: async () => { state.escritas.push(`${who}:delete`); return { error: null }; } }),
  insert: async () => { state.escritas.push(`${who}:insert`); return { error: null }; },
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: table("servico") }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ sessionAal: async () => state.nivel }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") } }));

import { regenerateRecoveryCodes } from "@/app/actions/settings/regenerateRecoveryCodes";
import { enrollMfa } from "@/app/actions/auth/enrollMfa";
import { confirmMfaEnroll } from "@/app/actions/auth/confirmMfaEnroll";

const VERIFICADO = { id: "f1", factor_type: "totp", status: "verified" };
const NOT_CONFIRMED = { id: "f2", factor_type: "totp", status: "unverified" };

beforeEach(() => {
  vi.stubEnv("INTERNAL_SECRET", "segredo-da-instalacao");
  state.nivel = "aal1";
  state.fatores = [];
  state.escritas = [];
  state.provedor = [];
  state.servico = true;
  state.listaFalha = false;
  const notes = (name: string) => async () => {
    state.provedor.push(name);
    return name === "enroll"
      ? { data: { id: "f-novo", totp: { uri: "otpauth://x", secret: "S" } }, error: null }
      : { data: { id: "c1" }, error: null };
  };
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: "eu" } }, error: null }),
      mfa: {
        listFactors: async () =>
          state.listaFalha
            ? { data: null, error: { message: "indisponível" } }
            : {
                data: { all: state.fatores, totp: state.fatores.filter((f) => f.factor_type === "totp") },
                error: null,
              },
        unenroll: notes("unenroll"),
        enroll: notes("enroll"),
        challenge: notes("challenge"),
        verify: notes("verify"),
      },
    },
    from: table("usuario"),
  } as never);
});

describe("regenerate recovery codes", () => {
  it("aal1 session with factor checked is refused with mfa_required and nothing is written", async () => {
    state.fatores = [VERIFICADO];
    expect(await regenerateRecoveryCodes()).toEqual({ ok: false, error: "mfa_required" });
    expect(state.escritas).toEqual([]);
  });

  it("session without known level is also refused", async () => {
    state.fatores = [VERIFICADO];
    state.nivel = null;
    expect(await regenerateRecoveryCodes()).toEqual({ ok: false, error: "mfa_required" });
    expect(state.escritas).toEqual([]);
  });

  it("aal2 session generates 10 codes and exchanges the old ones", async () => {
    state.fatores = [VERIFICADO];
    state.nivel = "aal2";
    const r = await regenerateRecoveryCodes();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.recovery_codes).toHaveLength(10);
    expect(state.escritas).toEqual(["servico:delete", "servico:insert"]);
  });

  it("without the service client, refuses with service_unavailable and does not record through the user's client", async () => {
    state.fatores = [VERIFICADO];
    state.nivel = "aal2";
    state.servico = false;
    expect(await regenerateRecoveryCodes()).toEqual({ ok: false, error: "service_unavailable" });
    expect(state.escritas).toEqual([]);
  });

  it("no factor checked follows mfa_not_enrolled", async () => {
    state.nivel = "aal2";
    expect(await regenerateRecoveryCodes()).toEqual({ ok: false, error: "mfa_not_enrolled" });
  });
});

describe("register a new factor", () => {
  it("with factor checked, aal1 session is refused before touching the provider", async () => {
    state.fatores = [VERIFICADO, NOT_CONFIRMED];
    expect(await enrollMfa()).toEqual({ ok: false, error: "mfa_required" });
    expect(state.provedor).toEqual([]);
  });

  it("with verified factor, session aal2 register", async () => {
    state.fatores = [VERIFICADO];
    state.nivel = "aal2";
    expect((await enrollMfa()).ok).toBe(true);
    expect(state.provedor).toContain("enroll");
  });

  it("without the list of factors, refusal instead of treating as first registration", async () => {
    state.listaFalha = true;
    expect((await enrollMfa()).ok).toBe(false);
    expect(state.provedor).toEqual([]);
  });

  it("first registration (no factors verified) follows in aal1", async () => {
    state.fatores = [NOT_CONFIRMED];
    expect((await enrollMfa()).ok).toBe(true);
    expect(state.provedor).toEqual(["unenroll", "enroll"]);
  });
});

describe("confirm a new factor", () => {
  it("with factor checked, aal1 session is refused without challenge and without codes", async () => {
    state.fatores = [VERIFICADO, NOT_CONFIRMED];
    expect(await confirmMfaEnroll("123456", "f2")).toEqual({ ok: false, error: "mfa_required" });
    expect(state.provedor).toEqual([]);
    expect(state.escritas).toEqual([]);
  });

  it("with factor checked, aal2 session confirms and issues codes", async () => {
    state.fatores = [VERIFICADO, NOT_CONFIRMED];
    state.nivel = "aal2";
    const r = await confirmMfaEnroll("123456", "f2");
    expect(r.ok).toBe(true);
    expect(state.escritas).toEqual(["servico:delete", "servico:insert"]);
  });

  it("without the service client, refuses before the challenge and does not record through the user client", async () => {
    state.fatores = [NOT_CONFIRMED];
    state.servico = false;
    expect(await confirmMfaEnroll("123456", "f2")).toEqual({ ok: false, error: "service_unavailable" });
    expect(state.provedor).toEqual([]);
    expect(state.escritas).toEqual([]);
  });

  it("without the list of factors, refusal without challenge and without codes", async () => {
    state.listaFalha = true;
    expect((await confirmMfaEnroll("123456", "f2")).ok).toBe(false);
    expect(state.provedor).toEqual([]);
    expect(state.escritas).toEqual([]);
  });

  it("first registration confirms in aal1", async () => {
    state.fatores = [NOT_CONFIRMED];
    const r = await confirmMfaEnroll("123456", "f2");
    expect(r.ok).toBe(true);
    expect(state.provedor).toEqual(["challenge", "verify"]);
  });
});
