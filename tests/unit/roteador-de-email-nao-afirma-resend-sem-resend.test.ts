import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = { smtp: false, resend: false };

vi.mock("@/lib/email/config", () => ({
  getSmtpConfig: async () => ({}),
}));
vi.mock("@/lib/email/smtp", () => ({
  isSmtpConfigured: () => estado.smtp,
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/email/resend", () => ({
  // ASSÍNCRONA, como ficou no #1194 — é exatamente a mudança que expôs o defeito.
  isEmailConfigured: async () => estado.resend,
  sendEmail: vi.fn(),
}));

describe("transporteEmVigor — quem entrega DE FATO", () => {
  beforeEach(() => {
    estado.smtp = false;
    estado.resend = false;
  });

  it("instalação recém-subida, sem SMTP e sem Resend: 'nenhum', nunca 'resend'", async () => {
    // O CASO DO DEFEITO. Com a promessa testada no lugar do valor, isto dava
    // "resend" — e a tela mentia.
    const { transporteEmVigor } = await import("@/lib/email/roteador");
    expect(await transporteEmVigor()).toBe("nenhum");
  });

  it("sem SMTP e COM Resend: 'resend'", async () => {
    // Controle positivo: sem ele, um roteador que devolvesse sempre "nenhum"
    // passaria no caso acima e o teste não distinguiria nada.
    estado.resend = true;
    const { transporteEmVigor } = await import("@/lib/email/roteador");
    expect(await transporteEmVigor()).toBe("resend");
  });

  it("com SMTP: 'smtp', mesmo com Resend configurada", async () => {
    estado.smtp = true;
    estado.resend = true;
    const { transporteEmVigor } = await import("@/lib/email/roteador");
    expect(await transporteEmVigor()).toBe("smtp");
  });
});

describe("emailConfigurado — existe algum caminho?", () => {
  beforeEach(() => {
    estado.smtp = false;
    estado.resend = false;
  });

  it("sem nada configurado: false", async () => {
    const { emailConfigurado } = await import("@/lib/email/roteador");
    expect(await emailConfigurado()).toBe(false);
  });

  it("só com Resend: true", async () => {
    estado.resend = true;
    const { emailConfigurado } = await import("@/lib/email/roteador");
    expect(await emailConfigurado()).toBe(true);
  });
});
