import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  escrita: vi.fn(),
  audit: vi.fn(),
  log: vi.fn(),
  upsert: vi.fn(),
  leituraSenha: vi.fn(),
}));

vi.mock("@/lib/auth/requirePlatformAdmin", () => ({
  requirePlatformAdminEscrita: deps.escrita,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/logger", () => ({
  logger: { error: deps.log, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => deps.leituraSenha(),
        }),
      }),
      upsert: (...args: unknown[]) => deps.upsert(...args),
    }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));

import {
  FONTE_DO_FORMATO_DO_ENDERECO,
  MENSAGEM_DA_FALHA_AO_SALVAR_SMTP,
  MENSAGEM_DO_ENDERECO_DE_SERVIDOR,
  MENSAGEM_DO_REMETENTE_INVALIDO,
} from "@/lib/email/config";
import { updateSmtp } from "./smtp";

/** The issue's case, verbatim. */
const REPORTED_ADDRESS = "supabase_inbucket_deskcomm-crm";

type EntradaDoFormulario = {
  host: string;
  port: string;
  security: "starttls" | "tls" | "none";
  username: string;
  password: string;
  from_email: string;
  from_name: string;
};

const entrada = (extra: Partial<EntradaDoFormulario> = {}): EntradaDoFormulario => ({
  host: "smtp.empresa.com",
  port: "587",
  security: "starttls",
  username: "nao-responda@empresa.com",
  password: "",
  from_email: "nao-responda@empresa.com",
  from_name: "Business",
  ...extra,
});

const constraintError = (constraint: string) => ({
  code: "23514",
  message: `new row for relation "platform_smtp_settings" violates check constraint "${constraint}"`,
  details: null,
  hint: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  deps.escrita.mockResolvedValue({ user: { id: "eu" } });
  deps.upsert.mockResolvedValue({ error: null });
  deps.leituraSenha.mockResolvedValue({
    data: { smtp_password_encrypted: null },
    error: null,
  });
});

describe("the SMTP server address does not reach the screen raw (issue #2804)", () => {
  it("⭐ the `_` in the container name (the reported case) is ACCEPTED — item 2 decision", async () => {
    const r = await updateSmtp(entrada({ host: ENDERECO_DO_RELATO }));

    expect(r).toEqual({ ok: true });
    expect(deps.upsert, "o endereço aceito não chegou à escrita").toHaveBeenCalledWith(
      expect.objectContaining({ smtp_host: ENDERECO_DO_RELATO }),
      expect.anything(),
    );
  });

  it("a local relay with `_` (meu_relay) is also accepted", async () => {
    const r = await updateSmtp(entrada({ host: "meu_relay" }));

    expect(r).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ smtp_host: "meu_relay" }),
      expect.anything(),
    );
  });

  it("space, slash, and scheme are STILL rejected before writing, without database text", async () => {
    for (const host of ["https://smtp.empresa.com", "smtp.empresa.com/", "smtp empresa.com"]) {
      const r = await updateSmtp(entrada({ host }));
      expect(r, host).toEqual({ ok: false, error: MENSAGEM_DO_ENDERECO_DE_SERVIDOR });
    }
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it("falling into the host constraint (a race with the database) still returns the field message, with the raw text in the log", async () => {
    deps.upsert.mockResolvedValue({ error: constraintError("platform_smtp_settings_host") });

    const r = await updateSmtp(entrada());

    expect(r).toEqual({ ok: false, error: MENSAGEM_DO_ENDERECO_DE_SERVIDOR });
    expect(JSON.stringify(r)).not.toContain("check constraint");
    // The full text exists — in the server log, which is where someone acts on it.
    expect(deps.log).toHaveBeenCalledWith(
      expect.stringContaining("[email.config]"),
      expect.objectContaining({ detail: expect.stringContaining("platform_smtp_settings_host") }),
    );
  });

  it("the sender constraint has its own message", async () => {
    deps.upsert.mockResolvedValue({ error: constraintError("platform_smtp_settings_from_email") });

    const r = await updateSmtp(entrada());

    expect(r).toEqual({ ok: false, error: MENSAGEM_DO_REMETENTE_INVALIDO });
  });

  it("failure reading the existing password stops the save and preserves the password in the database", async () => {
    deps.leituraSenha.mockResolvedValue({
      data: null,
      error: {
        code: "08006",
        message: "connection failure",
        details: null,
        hint: null,
      },
    });

    const r = await updateSmtp(entrada());

    expect(r).toEqual({ ok: false, error: MENSAGEM_DA_FALHA_AO_SALVAR_SMTP });
    expect(JSON.stringify(r)).not.toContain("connection failure");
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledWith(
      expect.stringContaining("[email.config]"),
      expect.objectContaining({ code: "08006" }),
    );
  });

  it("an unexpected database error becomes the generic message — no Postgres text in the response", async () => {
    deps.upsert.mockResolvedValue({
      error: { code: "08006", message: "connection failure", details: null, hint: null },
    });

    const r = await updateSmtp(entrada());

    expect(r).toEqual({ ok: false, error: MENSAGEM_DA_FALHA_AO_SALVAR_SMTP });
    expect(JSON.stringify(r)).not.toContain("connection failure");
    expect(deps.log).toHaveBeenCalled();
  });

  it("a valid address is saved (trimmed) without confusing success with rejection", async () => {
    const r = await updateSmtp(entrada({ host: "  smtp.empresa.com  " }));

    expect(r).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ smtp_host: "smtp.empresa.com" }),
      expect.anything(),
    );
    expect(deps.audit).toHaveBeenCalled();
  });

  it("an empty address remains the 'delete' the constraint accepts as NULL", async () => {
    const r = await updateSmtp(entrada({ host: "" }));

    expect(r).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ smtp_host: null }),
      expect.anything(),
    );
  });
});

describe("the screen rule and the database rule are the same (#2804)", () => {
  const CHECK_DO_HOST =
    /(?:add )?constraint platform_smtp_settings_host\s+check \(smtp_host is null or smtp_host ~ '([^']+)'\)/g;

  function lastFormatInSql(file: string): string | undefined {
    const content = readFileSync(join(process.cwd(), file), "utf8");
    return [...content.matchAll(CHECK_DO_HOST)].at(-1)?.[1];
  }

  it.each([
    "supabase/baseline.sql",
    "supabase/migrations/20261015090000_0669_o_endereco_do_servidor_aceita_sublinhado.sql",
  ])("%s declares, last, the same format as lib/email/config.ts", (file) => {
    const format = lastFormatInSql(file);
    // Positive control: a scan that finds nothing must not pass as "all good".
    expect(formato).toBeDefined();
    expect(formato).toBe(FONTE_DO_FORMATO_DO_ENDERECO);
  });
});
