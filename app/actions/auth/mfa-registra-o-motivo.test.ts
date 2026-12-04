import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: () => null })) }));
vi.mock("@/lib/branding/saida", () => ({
  outputBranding: vi.fn(async () => ({ nome: "Marca de Teste" })),
}));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => true,
}));
// Only the service client can write recovery codes (0755).
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      delete: () => ({ eq: async () => ({ error: null }) }),
      insert: async () => ({ error: null }),
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("qrcode", () => ({
  default: { toDataURL: vi.fn(async () => "data:image/png;base64,QR") },
}));

import { confirmMfaEnroll } from "./confirmMfaEnroll";
import { enrollMfa } from "./enrollMfa";

// ── provider configured per option ──────────────────────────────────────────

type ProviderError = { name: string; message: string; code: string; status: number };

/** Same shape as `AuthApiError` from `@supabase/auth-js`. */
function error(message: string, code: string): ProviderError {
  return { name: "AuthApiError", message, code, status: 422 };
}

const OLD_FACTOR = { id: "f-antigo", factor_type: "totp", status: "unverified" };

type Options = {
  fatores?: Array<{ id: string; factor_type: string; status: string }>;
  segredo?: string;
  falhaNoUnenroll?: ProviderError;
  falhaNoEnroll?: ProviderError;
  falhaNoChallenge?: ProviderError;
  falhaNoVerify?: ProviderError;
};

function provider(options: Options) {
  const calls = {
    listFactors: vi.fn(),
    unenroll: vi.fn(),
    enroll: vi.fn(),
    challenge: vi.fn(),
    verify: vi.fn(),
  };

  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: "eu" } }, error: null }),
      mfa: {
        listFactors: async () => {
          calls.listFactors();
          return { data: { all: options.fatores ?? [] }, error: null };
        },
        unenroll: async (args: { factorId: string }) => {
          calls.unenroll(args);
          return { data: null, error: options.falhaNoUnenroll ?? null };
        },
        enroll: async (args: unknown) => {
          calls.enroll(args);
          if (options.falhaNoEnroll) return { data: null, error: options.falhaNoEnroll };
          return {
            data: {
              id: "f-novo",
              type: "totp",
              totp: {
                qr_code: "<svg/>",
                uri: "otpauth://totp/Marca%20de%20Teste:eu?secret=…",
                secret: options.segredo ?? "SEGREDO-DE-TESTE",
              },
            },
            error: null,
          };
        },
        challenge: async (args: { factorId: string }) => {
          calls.challenge(args);
          if (options.falhaNoChallenge) return { data: null, error: options.falhaNoChallenge };
          return { data: { id: "c1" }, error: null };
        },
        verify: async (args: { factorId: string; challengeId: string; code: string }) => {
          calls.verify(args);
          if (options.falhaNoVerify) return { data: null, error: options.falhaNoVerify };
          return { data: { access_token: "token" }, error: null };
        },
      },
    },
    from: () => ({ insert: async () => ({ error: null }) }),
  } as never);

  return calls;
}

// ── logger output, read line by line ────────────────────────────────────────

let cruas: string[] = [];

beforeEach(() => {
  vi.stubEnv("INTERNAL_SECRET", "segredo-da-instalacao");
  cruas = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    cruas.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Parsed structured log lines (ignores non-JSON output). */
function rows(): Array<Record<string, unknown>> {
  return cruas
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((o): o is Record<string, unknown> => o !== null && typeof o.msg === "string");
}

/** Logger envelope keys, excluding the entry's context. */
const ENVELOPE_KEYS = ["level", "msg", "ts"];
/** The only context fields these actions may log (#3161). */
const CONTEXT_KEYS = ["code", "error", "factor_id"];

// ── 1. enrollment failure ───────────────────────────────────────────────────

const MOTIVO_DO_ENROLL = 'A factor with the friendly name "Acesso 2026-10-21" already exists';

describe("enrollMfa logs the failure reason on the server", () => {
  it("failed enrollment logs the provider reason and returns the same error as before", async () => {
    provider({ falhaNoEnroll: error(MOTIVO_DO_ENROLL, "mfa_factor_name_conflict") });

    const result = await enrollMfa();

    expect(result).toEqual({ ok: false, error: "enroll_failed", message: MOTIVO_DO_ENROLL });
    expect(rows()).toEqual([
      expect.objectContaining({
        level: "error",
        msg: "[mfa-cadastro] o provedor recusou o cadastro do fator",
        code: "mfa_factor_name_conflict",
        error: MOTIVO_DO_ENROLL,
      }),
    ]);
  });

  it("logs an unconfirmed factor removal failure instead of swallowing it", async () => {
    const calls = provider({
      fatores: [OLD_FACTOR],
      falhaNoUnenroll: error("factor not found", "mfa_factor_not_found"),
    });

    const result = await enrollMfa();

    // The `unenroll` result is read: it was called for the right factor…
    expect(calls.unenroll).toHaveBeenCalledWith({ factorId: "f-antigo" });
    // …and its failure was logged with the reason the later "already exists"
    // would hide (#3156 shows a generic message on the screen).
    expect(rows()).toEqual([
      expect.objectContaining({
        level: "error",
        msg: "[mfa-cadastro] o fator não confirmado não pôde ser removido",
        factor_id: "f-antigo",
        code: "mfa_factor_not_found",
        error: "factor not found",
      }),
    ]);
    // Enrollment continues: removing the old factor is not a prerequisite for the new one.
    expect(result.ok).toBe(true);
  });

  it("successful enrollment does not add a failure log entry", async () => {
    provider({ fatores: [] });

    expect((await enrollMfa()).ok).toBe(true);
    expect(rows()).toEqual([]);
  });
});

// ── 2. confirmation failure ─────────────────────────────────────────────────

describe("confirmMfaEnroll logs the failure reason on the server", () => {
  it("a failed challenge logs the provider reason", async () => {
    provider({ falhaNoChallenge: error("challenge failed", "mfa_challenge_failed") });

    const result = await confirmMfaEnroll("131313", "f-novo");

    expect(result).toEqual({
      ok: false,
      error: "challenge_failed",
      message: "challenge failed",
    });
    expect(rows()).toEqual([
      expect.objectContaining({
        level: "error",
        msg: "[mfa-confirmacao] o provedor recusou o desafio do fator",
        factor_id: "f-novo",
        code: "mfa_challenge_failed",
        error: "challenge failed",
      }),
    ]);
  });

  it("a rejected code logs the provider reason", async () => {
    provider({ falhaNoVerify: error("Invalid TOTP code entered", "mfa_verify_failed") });

    const result = await confirmMfaEnroll("131313", "f-novo");

    expect(result).toEqual({
      ok: false,
      error: "verify_failed",
      message: "Invalid TOTP code entered",
    });
    expect(rows()).toEqual([
      expect.objectContaining({
        level: "error",
        msg: "[mfa-confirmacao] o provedor recusou o código do fator",
        factor_id: "f-novo",
        code: "mfa_verify_failed",
        error: "Invalid TOTP code entered",
      }),
    ]);
  });
});

// ── 3. CONTROL: what must not appear ─────────────────────────────────────────

const CODIGO_TOTP = "131313";
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

describe("what NEVER appears in the log", () => {
  it("CONTROL: neither the TOTP code nor the secret appears in any entry", async () => {
    // 1) Successful enrollment returns the SECRET to the client — it really exists
    //    in this process. Without this step, the control would be vacuous.
    provider({ fatores: [], segredo: SECRET });
    const enrollment = await enrollMfa();
    expect(enrollment).toEqual(expect.objectContaining({ ok: true, secret: SECRET }));

    // 2) All four failures log while the secret is live and the code passes through:
    provider({
      fatores: [OLD_FACTOR],
      falhaNoUnenroll: error("factor not found", "mfa_factor_not_found"),
      falhaNoEnroll: error(MOTIVO_DO_ENROLL, "mfa_factor_name_conflict"),
    });
    expect((await enrollMfa()).ok).toBe(false);

    provider({ falhaNoChallenge: error("challenge failed", "mfa_challenge_failed") });
    expect((await confirmMfaEnroll(CODIGO_TOTP, "f-novo")).ok).toBe(false);

    const calls = provider({
      falhaNoVerify: error("Invalid TOTP code entered", "mfa_verify_failed"),
    });
    expect((await confirmMfaEnroll(CODIGO_TOTP, "f-novo")).ok).toBe(false);

    // The code reached the provider: it is the same one that went through the action
    // and remained in memory when the log entry was written.
    expect(calls.verify).toHaveBeenCalledWith({
      factorId: "f-novo",
      challengeId: "c1",
      code: CODIGO_TOTP,
    });

    const logged = rows();
    expect(logged).toHaveLength(4);

    const all = cruas.join("\n");
    expect(all).not.toContain(CODIGO_TOTP);
    expect(all).not.toContain(SECRET);

    // The shape is CLOSED: only envelope keys and the three context keys.
    // A secret could only appear in the log if there were a field for it.
    for (const line of logged) {
      // The logger envelope is present…
      expect(line.level).toBe("error");
      expect(typeof line.msg).toBe("string");
      expect(typeof line.ts).toBe("string");
      // …with no keys other than the envelope and the three context keys.
      for (const key of Object.keys(line)) {
        expect([...ENVELOPE_KEYS, ...CONTEXT_KEYS]).toContain(key);
      }
    }
  });
});

// ── 4. the existing screen does not regress ─────────────────────────────────

describe("the current screen message stays unchanged (#3156)", () => {
  it("all three errors still return the same object, including `message`", async () => {
    provider({ falhaNoEnroll: error(MOTIVO_DO_ENROLL, "mfa_factor_name_conflict") });
    expect(await enrollMfa()).toEqual({
      ok: false,
      error: "enroll_failed",
      message: MOTIVO_DO_ENROLL,
    });

    provider({ falhaNoChallenge: error("challenge failed", "mfa_challenge_failed") });
    expect(await confirmMfaEnroll(CODIGO_TOTP, "f-novo")).toEqual({
      ok: false,
      error: "challenge_failed",
      message: "challenge failed",
    });

    provider({ falhaNoVerify: error("Invalid TOTP code entered", "mfa_verify_failed") });
    expect(await confirmMfaEnroll(CODIGO_TOTP, "f-novo")).toEqual({
      ok: false,
      error: "verify_failed",
      message: "Invalid TOTP code entered",
    });
  });
});
