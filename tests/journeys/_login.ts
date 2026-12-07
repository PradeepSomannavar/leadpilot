import * as fs from "node:fs";
import * as path from "node:path";

import type { Page } from "@playwright/test";

import { generateTotp, msUntilNextTotpWindow } from "../e2e/utils/totp";

export interface E2eCreds {

  org_id: string;
  password: string;
  users: Record<string, { email: string } | undefined>;
  admin_totp?: { secret: string };
}

export function readCredentials(): E2eCreds {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
  ) as E2eCreds;
}

const ALREADY_LOGGED = /\/(app|onboarding)\//;

let lastCode: string | null = null;

export async function loginAdmin(page: Page): Promise<void> {
  const creds = readCredentials();
  const secret = creds.admin_totp?.secret;
  if (!secret) {
    throw new Error(".e2e-creds.json sem admin_totp — rode scripts/seed-e2e-credentials.ts");
  }

  await page.goto("/login");
  await page.locator("#email").fill(creds.users.admin!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });

  for (let attempt = 0; attempt < 3; attempt++) {

    if (ALREADY_LOGGED.test(page.url())) return;

    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);


    let code = generateTotp(secret);
    if (code === lastCode) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 500);
      code = generateTotp(secret);
    }
    lastCode = code;

    await page.locator('input[aria-label="Dígito 1"]').click({ timeout: 15_000 });
    await page.keyboard.type(code, { delay: 40 });
    try {

      await page.waitForURL(ALREADY_LOGGED, { timeout: 30_000 });
      return;
    } catch {
      if (ALREADY_LOGGED.test(page.url())) return;
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA falhou após 3 tentativas de TOTP");
}
