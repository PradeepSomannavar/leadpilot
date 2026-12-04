import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";

const PASSWORD_IN_LIGHT = "senha-do-smtp-que-nao-pode-vazar";

let user: { is_platform_admin: boolean; idioma: "pt-BR" } | null = null;
let config: Record<string, unknown>;

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => user }));
vi.mock("@/lib/email/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/config")>()),
  getSmtpConfig: async () => config,
}));


let resendEnabled = false;
vi.mock("@/lib/email/resend", () => ({
  isEmailConfigured: () => resendEnabled,
  sendEmail: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import Page from "@/app/admin/(protected)/email/page";
import { FormularioDeSmtp } from "@/app/admin/(protected)/email/_form";

beforeEach(() => {
  user = { is_platform_admin: true, idioma: "pt-BR" };
  resendEnabled = false;
  config = {
    host: "smtp.revenda.com.br",
    port: 587,
    security: "starttls",
    username: "nao-responda@revenda.com.br",
    password: PASSWORD_IN_LIGHT,
    fromEmail: "nao-responda@revenda.com.br",
    fromName: "Vendas Turbo",
    source: "database",
  };
});

afterEach(cleanup);

type Props = Parameters<typeof FormularioDeSmtp>[0];

async function propsOfPage(): Promise<Props> {
  const element = (await Page()) as unknown as { type: unknown; props: Props };
  expect(element.type).toBe(FormularioDeSmtp);
  return element.props;
}

describe("/admin/email — what the page delivers to the browser", () => {
  it("⭐ with a recorded password, the password does NOT go through — just the fact that it exists", async () => {
    const props = await propsOfPage();

    expect(JSON.stringify(props), "a página entregou a senha do SMTP ao navegador").not.toContain(
      PASSWORD_IN_LIGHT,
    );
    expect(props).toMatchObject({
      temSenhaSalva: true,
      host: "smtp.revenda.com.br",
      remetente: "nao-responda@revenda.com.br",
      origem: "database",
      transporte: "smtp",
    });
  });

  it("installation that never configured: no password, and SMTP is not in effect", async () => {
    config = {
      host: "",
      port: 587,
      security: "starttls",
      username: "",
      password: "",
      fromEmail: "",
      fromName: "",
      source: "none",
    };

    const props = await propsOfPage();

    expect(props).toMatchObject({ temSenhaSalva: false, transporte: "nenhum", origem: "none" });
  });

  it("host without sender does not count as effective — half configuration does not deliver email", async () => {
    config = { ...config, fromEmail: "" };

    expect((await propsOfPage()).transporte).toBe("nenhum");
  });

  it("installation that already sends e-mail via the external service reads this, not 'not in use'", async () => {


    config = { ...config, host: "", fromEmail: "", password: "", source: "none" };
    resendEnabled = true;

    expect((await propsOfPage()).transporte).toBe("resend");
  });

  it("anyone who doesn't own the installation doesn't see the screen", async () => {
    user = { is_platform_admin: false, idioma: "pt-BR" };

    await expect(propsOfPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
