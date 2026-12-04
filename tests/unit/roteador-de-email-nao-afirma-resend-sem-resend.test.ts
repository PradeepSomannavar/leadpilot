import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { smtp: false, resend: false };

vi.mock("@/lib/email/config", () => ({
  getSmtpConfig: async () => ({}),
}));
vi.mock("@/lib/email/smtp", () => ({
  isSmtpConfigured: () => state.smtp,
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/email/resend", () => ({

  isEmailConfigured: async () => state.resend,
  sendEmail: vi.fn(),
}));

describe("transportationEmVigor — who actually delivers", () => {
  beforeEach(() => {
    state.smtp = false;
    state.resend = false;
  });

  it("freshly uploaded installation, without SMTP and without Resend: 'none', never 'resend'", async () => {


    const { transporteEmVigor: transportInEffective } = await import("@/lib/email/roteador");
    expect(await transportInEffective()).toBe("nenhum");
  });

  it("without SMTP and COM Resend: 'resend'", async () => {


    state.resend = true;
    const { transporteEmVigor: transportInEffective } = await import("@/lib/email/roteador");
    expect(await transportInEffective()).toBe("resend");
  });

  it("with SMTP: 'smtp', even with Resend configured", async () => {
    state.smtp = true;
    state.resend = true;
    const { transporteEmVigor: transportInEffective } = await import("@/lib/email/roteador");
    expect(await transportInEffective()).toBe("smtp");
  });
});

describe("emailConfigurado — is there a way?", () => {
  beforeEach(() => {
    state.smtp = false;
    state.resend = false;
  });

  it("with nothing configured: false", async () => {
    const { emailConfigurado: emailConfigured } = await import("@/lib/email/roteador");
    expect(await emailConfigured()).toBe(false);
  });

  it("only with Resend: true", async () => {
    state.resend = true;
    const { emailConfigurado: emailConfigured } = await import("@/lib/email/roteador");
    expect(await emailConfigured()).toBe(true);
  });
});
