import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "e2e-artifacts");
fs.mkdirSync(EVIDENCE, { recursive: true });

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  admin_totp?: { factor_id: string; secret: string };
}

function loadCreds(): Creds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.admin;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();

async function signInHowAdmin(page: Page): Promise<void> {
  const user = creds.users.admin;
  const secret = creds.admin_totp?.secret;
  expect(user, ".e2e-creds.json sem o usuário `admin`").toBeTruthy();
  expect(secret, "o seed não trouxe o segredo TOTP do admin — sem ele não há como entrar").toBeTruthy();

  await page.goto("/login");
  await page.locator("#email").fill(user!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (msUntilNextTotpWindow() < 3_000) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
    await page.locator('input[aria-label="Dígito 1"]').click();
    await page.keyboard.type(generateTotp(secret as string), { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 8_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA do admin não passou em 2 tentativas de TOTP");
}

async function signInHowManager(page: Page): Promise<void> {
  const user = creds.users.manager;
  expect(user, ".e2e-creds.json sem o usuário `manager`").toBeTruthy();
  await page.goto("/login");
  await page.locator("#email").fill(user!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test.describe("SIP trunk — permission and content of the pjsip.conf block", () => {
  test("admin arrives via navigation, saves, and the block to paste has the right host/user/endpoint", async ({
    page,
  }) => {
    await signInHowAdmin(page);

    await page.goto("/app/settings");
    const port = page.locator('a[href="/app/settings/voip-trunk"]').first();
    await expect(port, "não há porta para Trunk SIP em Configurações").toBeVisible();
    await port.click();
    await page.waitForURL(/\/app\/settings\/voip-trunk/);

    const suffix = `${Date.now().toString(36)}1`;
    const host = `sip-e2e-${suffix}.invariant.test`;
    const user = `e2e-user-${suffix}`;
    const password = `e2e-senha-${suffix}`;

    await page.locator("#host").fill(host);
    await page.locator("#username").fill(user);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: /^Salvar$/ }).click();

    const block = page.locator("pre");
    await expect(block, "o bloco pra colar não apareceu depois de salvar").toBeVisible({ timeout: 10_000 });
    const text = await block.innerText();

    expect(text, "o bloco não referencia o host salvo em nenhuma linha").toContain(host);
    expect(text, "o bloco não tem o usuário salvo (from_user=)").toContain(`from_user=${user}`);
    expect(text, "o bloco não tem a senha salva (password=)").toContain(`password=${password}`);
    expect(text, "o bloco não declara um endpoint [nome]").toMatch(/^\[[^\]]+\]/);

    const body = (await page.locator("body").innerText()).trim();
    const bodyWithoutBlock = body.replace(text, "").replaceAll(host, "").trim();
    expect(bodyWithoutBlock, "a tela mostra o que parece uma chave de tradução crua").not.toMatch(
      /\b[a-z]+(?:[._][a-z]+){2,}\b/,
    );
    expect(body).not.toMatch(/\{\{|\}\}|undefined|NaN|\[object Object\]/);

    const estouro = await page.evaluate(() => {
      const doc = document.documentElement;
      return { scroll: doc.scrollWidth, cliente: doc.clientWidth };
    });
    expect(
      estouro.scroll,
      `a página rola na horizontal (${estouro.scroll}px de conteúdo para ${estouro.cliente}px de tela)`,
    ).toBeLessThanOrEqual(estouro.cliente + 1);

    await page.screenshot({
      path: path.join(EVIDENCE, "trunk-sip-admin-salvo.png"),
      fullPage: true,
    });
  });

  test("manager only reads: fields disabled and without Save button", async ({ page }) => {
    await signInHowManager(page);

    await page.goto("/app/settings/voip-trunk");
    await expect(page.locator("#host")).toBeVisible();

    await expect(page.locator("#host")).toBeDisabled();
    await expect(page.locator("#username")).toBeDisabled();
    await expect(page.locator("#password")).toBeDisabled();
    await expect(
      page.getByRole("button", { name: /^Salvar$/ }),
      "manager viu o botão Salvar — a tela ofereceria uma escrita que a API rejeitaria (403)",
    ).toHaveCount(0);
  });
});
