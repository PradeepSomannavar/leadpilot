import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, type Page } from "@playwright/test";

import { generateTotp, msUntilNextTotpWindow } from "../utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

export interface E2eCredentials {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { secret: string; factor_id?: string };
  dono_totp?: { secret: string; factor_id?: string };
  default_agent_id?: string;
  capacidades?: { agent_id: string; version_id: string };
}

export function readCredentials(): E2eCredentials {
  if (!fs.existsSync(CREDS_PATH)) seedCredentials();
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2eCredentials;
}

export function seedCredentials(): E2eCredentials {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2eCredentials;
}

let lastCodeSent: string | null = null;

async function tryMfa(page: Page, secret: string, tentativas: number): Promise<boolean> {
  for (let i = 0; i < tentativas; i++) {
    if (msUntilNextTotpWindow() < 3_000 || generateTotp(secret) === lastCodeSent) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
    const code = generateTotp(secret);
    lastCodeSent = code;

    const digit = page.locator('input[aria-label="Dígito 1"]');
    await digit.waitFor({ state: "visible", timeout: 15_000 });
    for (let wait = 0; wait < 20 && (await digit.isDisabled()); wait++) {
      await page.waitForTimeout(500);
    }
    await digit.click();
    await page.keyboard.type(code, { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 10_000 });
      return true;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
  }
  return false;
}

export type LoginRole = "admin" | "dono";

export async function loginAsAdmin(page: Page, creds: E2eCredentials): Promise<E2eCredentials> {
  return loginAsRole(page, creds, "admin");
}

export async function loginAsOwner(page: Page, creds: E2eCredentials): Promise<E2eCredentials> {
  return loginAsRole(page, creds, "dono");
}

export async function loginAsRole(
  page: Page,
  creds: E2eCredentials,
  role: LoginRole,
): Promise<E2eCredentials> {
  let current = creds;

  for (let returns = 0; returns < 2; returns++) {
    const user = role === "dono" ? current.users.dono : current.users.admin;
    const factor = role === "dono" ? current.dono_totp : current.admin_totp;
    expect(
      user?.email,
      `sem \`${role}\` em \`users\` do .e2e-creds.json — rode seed-e2e-credentials.ts`,
    ).toBeTruthy();
    expect(
      factor?.secret,
      `sem \`${role}_totp\` no .e2e-creds.json — rode seed-e2e-credentials.ts`,
    ).toBeTruthy();

    await page.goto("/login");
    await page.locator("#email").fill(user!.email);
    await page.locator("#password").fill(current.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });

    if (await tryMfa(page, factor!.secret, 3)) return current;

    if (returns === 0) {
      current = seedCredentials();
      lastCodeSent = null;
    }
  }

  expect(
    false,
    "MFA falhou mesmo depois de re-semear as credenciais — o problema não é o fator rotacionado",
  ).toBe(true);
  return current;
}
