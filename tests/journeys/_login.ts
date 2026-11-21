import * as fs from "node:fs";
import * as path from "node:path";

import type { Page } from "@playwright/test";

import { generateTotp, msUntilNextTotpWindow } from "../e2e/utils/totp";

export interface E2eCreds {
  /** A org semeada por `scripts/seed-e2e-credentials.ts` — as jornadas filtram por ela. */
  org_id: string;
  password: string;
  users: Record<string, { email: string } | undefined>;
  admin_totp?: { secret: string };
}

export function lerCreds(): E2eCreds {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
  ) as E2eCreds;
}

const JA_LOGADO = /\/(app|onboarding)\//;

let ultimoCodigo: string | null = null;

export async function loginAdmin(page: Page): Promise<void> {
  const creds = lerCreds();
  const secret = creds.admin_totp?.secret;
  if (!secret) {
    throw new Error(".e2e-creds.json sem admin_totp — rode scripts/seed-e2e-credentials.ts");
  }

  await page.goto("/login");
  await page.locator("#email").fill(creds.users.admin!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });

  for (let tentativa = 0; tentativa < 3; tentativa++) {
    // Defeito 1: a tentativa anterior pode ter passado enquanto esperávamos.
    if (JA_LOGADO.test(page.url())) return;

    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);

    // Espera a próxima janela em vez de reenviar um código já queimado.
    let codigo = generateTotp(secret);
    if (codigo === ultimoCodigo) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 500);
      codigo = generateTotp(secret);
    }
    ultimoCodigo = codigo;

    await page.locator('input[aria-label="Dígito 1"]').click({ timeout: 15_000 });
    await page.keyboard.type(codigo, { delay: 40 });
    try {
      // Defeito 2: 30s, não 10s.
      await page.waitForURL(JA_LOGADO, { timeout: 30_000 });
      return;
    } catch {
      if (JA_LOGADO.test(page.url())) return;
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA falhou após 3 tentativas de TOTP");
}
