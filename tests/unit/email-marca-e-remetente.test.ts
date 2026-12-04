import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import type { SmtpConfig } from "@/lib/email/config";
import { buildInviteEmail } from "@/lib/email/templates/invite";

const BRAND: OutputBranding = {
  nome: "Vendas Turbo",
  logoUrl: null,
  accent: "#2f6f4e",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};

describe("team invitation", () => {
  const invitation = () =>
    buildInviteEmail({
      inviterName: "Ana",
      orgName: "Clínica Bem Viver",
      acceptUrl: "https://crm.exemplo.com.br/team/accept-invite/tok",
      role: "agent",
      expiresAt: new Date("2026-08-20T12:00:00.000Z"),
      marca: BRAND,
    });

  it("subject and body bear the brand of the invitee, not that of the product", () => {
    const { subject, html, text } = invitation();

    expect(subject).toContain("Vendas Turbo");
    expect(html).toContain("Vendas Turbo");
    expect(text).toContain("Vendas Turbo");
    expect(`${subject} ${html} ${text}`).not.toMatch(/deskcomm/i);
  });

  it("the button uses the accent AND calculated front — not a fixed blue", () => {
    const { html } = invitation();

    expect(html).toContain(`background:${BRAND.accent}`);
    expect(html).toContain(`color:${BRAND.accentFg}`);


    expect(html).not.toContain("#0ea5e9");
  });

  it("the rest of the body comes from ruler neutrals, not invented grays", () => {
    const { html } = invitation();

    expect(html).toContain(OUTPUT_NEUTRALS.texto);
    expect(html).toContain(OUTPUT_NEUTRALS.suave);

    for (const orphan of ["#1c1917", "#57534e", "#78716c", "#f5f5f4", "#0c0a09"]) {
      expect(html).not.toContain(orphan);
    }
  });

  it("the logo of the person invited is at the top, with dimension in ATTRIBUTE", () => {
    const { html } = buildInviteEmail({
      inviterName: "Ana",
      orgName: "Clínica Bem Viver",
      acceptUrl: "https://crm.exemplo.com.br/team/accept-invite/tok",
      role: "agent",
      expiresAt: new Date("2026-08-20T12:00:00.000Z"),
      marca: { ...BRAND, logoUrl: "https://cdn.exemplo.test/revendedor.png" },
    });

    expect(html).toContain('src="https://cdn.exemplo.test/revendedor.png"');
    expect(html).toContain('height="40"');


    expect(html).toContain('alt="Vendas Turbo"');
  });

  it("without a logo configured, the body has no `<img>`", () => {
    expect(invitation().html).not.toContain("<img");
  });

  it("Logo URL with quotes does not escape attribute", () => {


    const { html } = buildInviteEmail({
      inviterName: "Ana",
      orgName: "Acme",
      acceptUrl: "https://x/y",
      role: "agent",
      expiresAt: new Date("2026-08-20T12:00:00.000Z"),
      marca: { ...BRAND, logoUrl: 'https://x/y.png" onerror="alert(1)' },
    });

    expect(html).not.toContain('onerror="alert(1)"');
    expect(html).toContain("&quot; onerror=&quot;alert(1)");
  });

  it("tag with HTML inside is escaped in the body", () => {


    const { html } = buildInviteEmail({
      inviterName: "Ana",
      orgName: "Acme",
      acceptUrl: "https://x/y",
      role: "agent",
      expiresAt: new Date("2026-08-20T12:00:00.000Z"),
      marca: { ...BRAND, nome: '<img src=x onerror="alert(1)">' },
    });

    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
  });
});

describe("remetente", () => {
  const ORIGINAIS = {
    key: process.env.RESEND_API_KEY,
    from: process.env.RESEND_FROM_EMAIL,
  };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    for (const [key, value] of [
      ["RESEND_API_KEY", ORIGINAIS.key],
      ["RESEND_FROM_EMAIL", ORIGINAIS.from],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.resetModules();
  });

  it("without RESEND_FROM_EMAIL there is no sender — and NEVER a product domain", async () => {
    process.env.RESEND_FROM_EMAIL = "";
    const { fromAddress } = await import("@/lib/email/resend");

    expect(fromAddress(process.env.RESEND_FROM_EMAIL ?? null, "Vendas Turbo")).toBeNull();
  });

  it("the address belongs to the operator and the NAME belongs to the brand", async () => {
    process.env.RESEND_FROM_EMAIL = "nao-responda@revenda.com.br";
    const { fromAddress } = await import("@/lib/email/resend");

    expect(fromAddress("nao-responda@revenda.com.br", "Vendas Turbo")).toBe(
      "Vendas Turbo <nao-responda@revenda.com.br>",
    );

    expect(fromAddress("nao-responda@revenda.com.br")).toBe("nao-responda@revenda.com.br");
  });

  it("brand name does not inject SMTP header", async () => {
    process.env.RESEND_FROM_EMAIL = "nao-responda@revenda.com.br";
    const { fromAddress } = await import("@/lib/email/resend");

    const sujo = fromAddress(
      "nao-responda@revenda.com.br",
      'Acme" <evil@x.com>\r\nBcc: vitima@y.com',
    );
    expect(sujo).not.toContain("\r");
    expect(sujo).not.toContain("\n");


    expect(sujo).toBe('"Acme evil@x.com Bcc: vitima@y.com" <nao-responda@revenda.com.br>');
  });

  it("ADDRESS with header character is rejected — it became screen entry in 0341", async () => {
    const { fromAddress } = await import("@/lib/email/resend");

    expect(fromAddress("ok@x.com\r\nBcc: vitima@y.com")).toBeNull();
    expect(fromAddress("ok@x.com\nBcc: vitima@y.com")).toBeNull();
    expect(fromAddress('"<evil@x.com>')).toBeNull();
    expect(fromAddress("a@x.com, b@y.com")).toBeNull();

    expect(fromAddress("ok@x.com")).toBe("ok@x.com");
  });

  it("key configured but sender empty = NOT CONFIGURED, not sending broken", async () => {
    process.env.RESEND_API_KEY = "re_chave_valida_de_teste";
    process.env.RESEND_FROM_EMAIL = "";
    const { sendEmail, isEmailConfigured } = await import("@/lib/email/resend");

    expect(await isEmailConfigured()).toBe(false);
    const r = await sendEmail({ to: "a@b.com", subject: "s", html: "<p>x</p>" });
    expect(r).toEqual({ ok: false, error: "not_configured" });
  });

  it("unverified domain has its own NAME, and does not become generic 'send_failed'", async () => {
    process.env.RESEND_API_KEY = "re_chave_valida_de_teste";
    process.env.RESEND_FROM_EMAIL = "nao-responda@revenda.com.br";
    vi.doMock("resend", () => ({
      Resend: class {
        emails = {
          send: async () => ({
            data: null,
            error: {
              name: "validation_error",
              message:
                "The revenda.com.br domain is not verified. Please add and verify your domain on https://resend.com/domains",
            },
          }),
        };
      },
    }));
    const { sendEmail } = await import("@/lib/email/resend");

    const r = await sendEmail({ to: "a@b.com", subject: "s", html: "<p>x</p>" });
    expect(r.error).toBe("dominio_nao_verificado");


    expect(r.details).toContain("not verified");
    vi.doUnmock("resend");
  });

  it("sending limit remains distinguishable from the rest", async () => {
    process.env.RESEND_API_KEY = "re_chave_valida_de_teste";
    process.env.RESEND_FROM_EMAIL = "nao-responda@revenda.com.br";
    vi.doMock("resend", () => ({
      Resend: class {
        emails = {
          send: async () => ({
            data: null,
            error: { name: "rate_limit_exceeded", message: "Too many requests" },
          }),
        };
      },
    }));
    const { sendEmail } = await import("@/lib/email/resend");

    expect((await sendEmail({ to: "a@b.com", subject: "s", html: "x" })).error).toBe(
      "rate_limited",
    );
    vi.doUnmock("resend");
  });
});

describe("sender — SMTP", () => {
  const config = {
    host: "smtp.revenda.com.br",
    port: 465,
    security: "tls" as const,
    username: "nao-responda@revenda.com.br",
    password: "segredo",
    fromEmail: "nao-responda@revenda.com.br",
    fromName: "",
    source: "environment" as const,
  };

  it("without a sender there is no outgoing email — and NEVER a product domain", async () => {
    const { formatFromAddress, isSmtpConfigured } = await import("@/lib/email/smtp");

    expect(isSmtpConfigured({ ...config, fromEmail: "" })).toBe(false);
    expect(formatFromAddress({ ...config, fromEmail: "" }, "Vendas Turbo")).toBeNull();
  });

  it("the address belongs to the operator and the NAME belongs to the brand", async () => {
    const { formatFromAddress } = await import("@/lib/email/smtp");

    expect(formatFromAddress(config, "Vendas Turbo")).toBe(
      "Vendas Turbo <nao-responda@revenda.com.br>",
    );

    expect(formatFromAddress(config)).toBe("nao-responda@revenda.com.br");
  });

  it("brand name does not inject SMTP header", async () => {
    const { formatFromAddress } = await import("@/lib/email/smtp");

    const sujo = formatFromAddress(config, 'Acme" <evil@x.com>\r\nBcc: vitima@y.com');
    expect(sujo).not.toContain("\r");
    expect(sujo).not.toContain("\n");


    expect(sujo).toBe('"Acme evil@x.com Bcc: vitima@y.com" <nao-responda@revenda.com.br>');
  });
});

describe("email router", () => {
  const BASE: SmtpConfig = {
    host: "",
    port: 587,
    security: "starttls",
    username: "",
    password: "",
    fromEmail: "",
    fromName: "",
    source: "none",
  };
  const WITH_SMTP: SmtpConfig = {
    ...BASE,
    host: "smtp.revenda.com.br",
    fromEmail: "nao-responda@revenda.com.br",
    source: "environment",
  };

  async function rotear(config: SmtpConfig) {
    vi.resetModules();
    const bySmtp = vi.fn(async () => ({ ok: true, id: "id-smtp" }));
    const byResend = vi.fn(async () => ({ ok: true, id: "id-resend" }));
    vi.doMock("@/lib/email/config", () => ({ getSmtpConfig: async () => config }));
    vi.doMock("@/lib/email/smtp", async () => ({
      ...(await vi.importActual<Record<string, unknown>>("@/lib/email/smtp")),
      sendEmail: bySmtp,
    }));
    vi.doMock("@/lib/email/resend", async () => ({
      ...(await vi.importActual<Record<string, unknown>>("@/lib/email/resend")),
      sendEmail: byResend,
      isEmailConfigured: () => true,
    }));
    const { sendEmail, transporteDeEmail: transportOfEmail } = await import("@/lib/email/roteador");
    const result = await sendEmail({ to: "a@b.com", subject: "s", html: "<p>x</p>" });
    const transport = await transportOfEmail();
    vi.doUnmock("@/lib/email/config");
    vi.doUnmock("@/lib/email/smtp");
    vi.doUnmock("@/lib/email/resend");
    vi.resetModules();
    return { resultado: result, transporte: transport, porSmtp: bySmtp, pelaResend: byResend };
  }

  it("with SMTP configured, the sending goes out via SMTP", async () => {
    const { resultado: result, transporte: transport, porSmtp: bySmtp, pelaResend: byResend } = await rotear(WITH_SMTP);

    expect(transport).toBe("smtp");
    expect(bySmtp).toHaveBeenCalledTimes(1);
    expect(byResend).not.toHaveBeenCalled();


    expect(result).toMatchObject({ ok: true, id: "id-smtp", via: "smtp" });
  });

  it("without SMTP configured, the sending FALLS ON RESEND — anyone who already had an email won’t miss out", async () => {
    const { resultado: result, transporte: transport, porSmtp: bySmtp, pelaResend: byResend } = await rotear(BASE);

    expect(transport).toBe("resend");
    expect(byResend).toHaveBeenCalledTimes(1);
    expect(bySmtp).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, id: "id-resend", via: "resend" });
  });

  it("host without sender is not SMTP configured — and it ends up in Resend, not in the void", async () => {
    const { transporte: transport, pelaResend: byResend } = await rotear({ ...WITH_SMTP, fromEmail: "" });

    expect(transport).toBe("resend");
    expect(byResend).toHaveBeenCalledTimes(1);
  });

  const ORIGINAIS_OF_RESEND = {
    key: process.env.RESEND_API_KEY,
    from: process.env.RESEND_FROM_EMAIL,
  };
  afterEach(() => {
    for (const [key, value] of [
      ["RESEND_API_KEY", ORIGINAIS_OF_RESEND.key],
      ["RESEND_FROM_EMAIL", ORIGINAIS_OF_RESEND.from],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.resetModules();
  });

  it("without EITHER of the two, the outcome continues to be not_configured", async () => {
    vi.resetModules();
    vi.doMock("@/lib/email/config", () => ({ getSmtpConfig: async () => BASE }));
    process.env.RESEND_API_KEY = "";
    process.env.RESEND_FROM_EMAIL = "";
    const { sendEmail, emailConfigurado: emailConfigured } = await import("@/lib/email/roteador");

    expect(await emailConfigured()).toBe(false);
    expect(await sendEmail({ to: "a@b.com", subject: "s", html: "x" })).toMatchObject({
      ok: false,
      error: "not_configured",
      via: "resend",
    });
    vi.doUnmock("@/lib/email/config");
    vi.resetModules();
  });
});
