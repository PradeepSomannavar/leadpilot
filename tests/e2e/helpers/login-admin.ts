import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, type Page } from "@playwright/test";

import { generateTotp, msUntilNextTotpWindow } from "../utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

export interface CredsE2E {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { secret: string; factor_id?: string };
  /** O fator do DONO DO SERVIDOR (`e2e-dono`), promovido a `platform_admins`. */
  dono_totp?: { secret: string; factor_id?: string };
  default_agent_id?: string;
  /** `mcp_agent` + versão criados por `scripts/seed-e2e-capacidades.ts`. */
  capacidades?: { agent_id: string; version_id: string };
}

export function lerCreds(): CredsE2E {
  if (!fs.existsSync(CREDS_PATH)) semearCredenciais();
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsE2E;
}

export function semearCredenciais(): CredsE2E {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsE2E;
}

let ultimoCodigoEnviado: string | null = null;

async function tentarMfa(page: Page, secret: string, tentativas: number): Promise<boolean> {
  for (let i = 0; i < tentativas; i++) {
    if (msUntilNextTotpWindow() < 3_000 || generateTotp(secret) === ultimoCodigoEnviado) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
    const codigo = generateTotp(secret);
    ultimoCodigoEnviado = codigo;

    const digito = page.locator('input[aria-label="Dígito 1"]');
    await digito.waitFor({ state: "visible", timeout: 15_000 });
    // O campo desabilita enquanto o código anterior é verificado.
    for (let espera = 0; espera < 20 && (await digito.isDisabled()); espera++) {
      await page.waitForTimeout(500);
    }
    await digito.click();
    await page.keyboard.type(codigo, { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 10_000 });
      return true;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
  }
  return false;
}

export type PapelDeLogin = "admin" | "dono";

export async function loginComoAdmin(page: Page, creds: CredsE2E): Promise<CredsE2E> {
  return loginComoPapel(page, creds, "admin");
}

/** O DONO DO SERVIDOR — quem alcança `/admin/**`. */
export async function loginComoDono(page: Page, creds: CredsE2E): Promise<CredsE2E> {
  return loginComoPapel(page, creds, "dono");
}

export async function loginComoPapel(
  page: Page,
  creds: CredsE2E,
  papel: PapelDeLogin,
): Promise<CredsE2E> {
  let atuais = creds;

  for (let volta = 0; volta < 2; volta++) {
    const usuario = papel === "dono" ? atuais.users.dono : atuais.users.admin;
    const fator = papel === "dono" ? atuais.dono_totp : atuais.admin_totp;
    expect(
      usuario?.email,
      `sem \`${papel}\` em \`users\` do .e2e-creds.json — rode seed-e2e-credentials.ts`,
    ).toBeTruthy();
    expect(
      fator?.secret,
      `sem \`${papel}_totp\` no .e2e-creds.json — rode seed-e2e-credentials.ts`,
    ).toBeTruthy();

    await page.goto("/login");
    await page.locator("#email").fill(usuario!.email);
    await page.locator("#password").fill(atuais.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });

    if (await tentarMfa(page, fator!.secret, 3)) return atuais;

    if (volta === 0) {
      atuais = semearCredenciais();
      ultimoCodigoEnviado = null;
    }
  }

  expect(
    false,
    "MFA falhou mesmo depois de re-semear as credenciais — o problema não é o fator rotacionado",
  ).toBe(true);
  return atuais;
}
