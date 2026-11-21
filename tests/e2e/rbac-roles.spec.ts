import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";
import AxeBuilder from "@axe-core/playwright";

import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

interface E2ECreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

function loadCreds(): E2ECreds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
    return !c.users?.viewer || !c.admin_totp?.secret;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
}

const creds = loadCreds();

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function loginWithTotp(page: Page, email: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);

  // Até 2 tentativas: um código pode expirar na borda da janela de 30s.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
    const code = generateTotp(secret);
    const firstDigit = page.locator('input[aria-label="Dígito 1"]');
    await firstDigit.click();
    await page.keyboard.type(code, { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 8_000 });
      return;
    } catch {
      // código rejeitado — espera a próxima janela e tenta de novo
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA challenge failed after 2 TOTP attempts");
}

async function expectNoBlockingA11y(page: Page, excludeSelector?: string): Promise<void> {
  let builder = new AxeBuilder({ page });
  if (excludeSelector) builder = builder.exclude(excludeSelector);
  const results = await builder.analyze();
  const blocking = results.violations.filter((v) =>
    ["serious", "critical"].includes(v.impact ?? ""),
  );
  expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
}

test.describe("rbac role matrix (spec 13 §4)", () => {
  test("agent é bloqueado em api-tokens e billing (403)", async ({ page }) => {
    await login(page, creds.users.agent!.email);

    await page.goto("/app/settings/api-tokens");
    await page.waitForURL(/\/403/);
    await expect(page.getByRole("heading", { name: /403 — Sem permissão/ })).toBeVisible();

    await page.goto("/app/settings/billing");
    await page.waitForURL(/\/403/);
    await expect(page.getByRole("heading", { name: /403 — Sem permissão/ })).toBeVisible();

    await expectNoBlockingA11y(page);
  });

  test("admin acessa api-tokens e billing (login com MFA TOTP)", async ({ page }) => {
    expect(creds.admin_totp?.secret, "seed deve gravar admin_totp em .e2e-creds.json").toBeTruthy();
    await loginWithTotp(page, creds.users.admin!.email, creds.admin_totp!.secret);

    await page.goto("/app/settings/api-tokens");
    await expect(page.getByRole("heading", { name: "API Tokens" })).toBeVisible();
    await expectNoBlockingA11y(page);

    await page.goto("/app/settings/billing");
    await expect(page.getByRole("heading", { name: "Plan and billing" })).toBeVisible();
    await expectNoBlockingA11y(page);
  });

  test("agent vê inbox e kanban", async ({ page }) => {
    await login(page, creds.users.agent!.email);

    await page.goto("/app/inbox");
    await expect(page.getByText("Select a conversation", { exact: true })).toBeVisible();
    await expectNoBlockingA11y(page, '[role="tablist"]');

    await page.goto("/app/kanban");
    await expect(page.getByRole("heading", { name: "Pipelines" })).toBeVisible();
    await expectNoBlockingA11y(page);
  });

  test("viewer não consegue enviar mensagem (403 no POST /api/v1/messages)", async ({ page }) => {
    await login(page, creds.users.viewer!.email);

    // Enforcement server-side (G2-01): requireRole("agent") roda antes de
    // qualquer validação de recurso — viewer recebe 403 forbidden_role.
    const res = await page.request.post("/api/v1/messages", {
      data: {
        conversation_id: "00000000-0000-4000-8000-000000000000",
        body: "mensagem de teste e2e",
        type: "text",
      },
    });
    expect(res.status()).toBe(403);
    const json = (await res.json()) as { error?: { code?: string } };
    expect(json.error?.code).toBe("forbidden_role");
  });
});
