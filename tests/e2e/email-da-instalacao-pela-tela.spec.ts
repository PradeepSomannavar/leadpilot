import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, test, expect, type Page } from "./helpers/test";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "email-da-instalacao");

interface E2ECreds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
  dono_totp?: { factor_id: string; secret: string };
}

function loadCreds(): E2ECreds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
    return !c.users?.dono || !c.admin_totp?.secret || !c.dono_totp?.secret || !c.org_id;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  execFileSync("npx", ["tsx", "scripts/seed-e2e-system-update.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
}

const creds = loadCreds();

async function loginWithTotp(page: Page, email: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click({ timeout: 15_000 });
  await page.waitForURL(/\/login\/mfa/);

  const digit1 = page.locator('input[aria-label="Dígito 1"]');
  const refusal = page.locator("form").getByRole("alert");

  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await digit1.click({ timeout: 15_000 });
    await page.keyboard.type(generateTotp(secret), { delay: 40 });

    const outcome = await Promise.race([
      page.waitForURL(/\/app\//, { timeout: 60_000 }).then(
        () => "entrou" as const,
        () => "sem-desfecho" as const,
      ),
      refusal.waitFor({ state: "visible", timeout: 60_000 }).then(
        () => "recusado" as const,
        () => "sem-desfecho" as const,
      ),
    ]);
    if (outcome === "entrou") return;
    if (outcome === "sem-desfecho") {
      throw new Error(
        `o desafio de MFA de ${email} não terminou em 60s. url=${page.url()}`,
      );
    }
    await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  }
  throw new Error(`MFA falhou depois de 2 tentativas para ${email} (url=${page.url()})`);
}

async function signInHowOwner(page: Page): Promise<void> {
  const email = creds.users.dono?.email;
  const secret = creds.dono_totp?.secret;
  expect(email, "sem `dono` no .e2e-creds.json").toBeTruthy();
  expect(secret, "sem `dono_totp` no .e2e-creds.json").toBeTruthy();
  await loginWithTotp(page, email!, secret!);
}

const SERVER = {
  host: "smtp.exemplo-e2e.test",
  porta: "465",
  usuario: "nao-responda@exemplo-e2e.test",
  senha: "senha-de-teste-do-smtp",
  remetente: "nao-responda@exemplo-e2e.test",
  nome: "Clínica Bem Viver",
};

test.beforeAll(() => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
});

test.describe("the installation email server, on the screen", () => {
  test("(1) the owner finds the screen THROUGH THE MENU, and it tells the honest status of whoever just installed it", async ({
    page,
  }) => {
    await signInHowOwner(page);

    await page.goto("/admin/dashboard");
    const port = page.getByRole("link", { name: "Email", exact: true });
    await expect(port, "não há porta para a tela de e-mail no menu do admin").toBeVisible({
      timeout: 15_000,
    });
    await port.click();
    await page.waitForURL(/\/admin\/email/);

    await expect(page.getByRole("heading", { level: 1 })).toContainText("Servidor de e-mail");
    await expect(page.getByTestId("smtp-estado")).toContainText(/link para copiar/i);
    await expect(page.getByTestId("smtp-host")).toHaveValue("");

    await page.setViewportSize({ width: 390, height: 844 });
    const estouro = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(estouro, `a tela rola ${estouro}px na horizontal a 390px de largura`).toBeLessThanOrEqual(0);

    await page.screenshot({ path: path.join(EVIDENCE, "1-recem-instalado.png"), fullPage: true });
  });

  test("(2) filling out and saving leaves the screen saying that the email has now been sent through it", async ({
    page,
  }) => {
    await signInHowOwner(page);
    await page.goto("/admin/email");

    await page.getByTestId("smtp-host").fill(SERVER.host);
    await page.getByTestId("smtp-port").fill(SERVER.porta);
    await page.getByTestId("smtp-security").selectOption("tls");
    await page.getByTestId("smtp-username").fill(SERVER.usuario);
    await page.getByTestId("smtp-password").fill(SERVER.senha);
    await page.getByTestId("smtp-from-email").fill(SERVER.remetente);
    await page.getByTestId("smtp-from-name").fill(SERVER.nome);
    await page.screenshot({ path: path.join(EVIDENCE, "2-preenchido.png"), fullPage: true });

    await page.getByTestId("smtp-salvar").click();
    await expect(page.getByText(/servidor de e-mail salvo/i)).toBeVisible({ timeout: 20_000 });

    await expect(page.getByTestId("smtp-estado")).toContainText(/em uso/i, { timeout: 20_000 });
    await page.screenshot({ path: path.join(EVIDENCE, "3-em-uso.png"), fullPage: true });
  });

  test("(3) when you return, the fields are there — and the PASSWORD does not return", async ({ page }) => {
    await signInHowOwner(page);
    await page.goto("/admin/email");

    await expect(page.getByTestId("smtp-host")).toHaveValue(SERVER.host);
    await expect(page.getByTestId("smtp-port")).toHaveValue(SERVER.porta);
    await expect(page.getByTestId("smtp-from-email")).toHaveValue(SERVER.remetente);
    await expect(page.getByTestId("smtp-from-name")).toHaveValue(SERVER.nome);

    await expect(page.getByTestId("smtp-password")).toHaveValue("");
    await expect(page.getByText(/já existe uma senha gravada/i)).toBeVisible();

    const html = await page.content();
    expect(html, "a senha do SMTP apareceu no HTML da tela").not.toContain(SERVER.senha);

    await page.getByTestId("smtp-testar").click();
    await expect(
      page.getByText(/não foi possível falar com o servidor|recusou o usuário e a senha/i),
    ).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: path.join(EVIDENCE, "4-senha-nao-volta.png"), fullPage: true });
  });

  test("(4) anyone who manages a COMPANY cannot reach the installation screen", async ({ page }) => {
    const email = creds.users.admin?.email;
    const secret = creds.admin_totp?.secret;
    expect(email, "sem `admin` no .e2e-creds.json").toBeTruthy();
    await loginWithTotp(page, email!, secret!);

    await page.goto("/admin/email");

    await expect(page).toHaveURL(/\/admin\/forbidden(\?|$)/);
    await expect(page.getByTestId("smtp-salvar")).toHaveCount(0);
  });
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  esperarARevelacaoNasCargas(page);
  try {
    await signInHowOwner(page);
    await page.goto("/admin/email");
    await page.getByTestId("smtp-host").fill("");
    await page.getByTestId("smtp-from-email").fill("");
    await page.getByTestId("smtp-username").fill("");
    await page.getByTestId("smtp-from-name").fill("");
    await page.getByTestId("smtp-salvar").click();
    await expect(page.getByText(/servidor de e-mail salvo/i)).toBeVisible({ timeout: 20_000 });
  } finally {
    await page.close();
  }
});
