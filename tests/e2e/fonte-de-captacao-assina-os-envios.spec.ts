import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page, type Locator } from "./helpers/test";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "assinatura-da-fonte-de-captacao");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();
const ts = Date.now();
const SOURCE_NAME = `E2E Assinatura ${ts}`;

function cardOf(locator: Locator): Locator {
  return locator.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' border-border ')][1]",
  );
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function selectFirstOption(page: Page, combobox: Locator): Promise<void> {
  await combobox.click();
  await page.getByRole("option").first().click();
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

test.describe("capture source — screen signature", () => {
  test.setTimeout(180_000);
  test.use({ actionTimeout: 10_000 });

  test("generates the secret on the screen, and the address starts to refuse those who do not sign", async ({
    page,
    request,
  }) => {
    let sourceId: string | undefined;
    fs.mkdirSync(EVIDENCE, { recursive: true });

    try {
      await login(page, creds.users.manager!.email);
      await page.goto(`${APP_URL}/app/webhooks`);

      await page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.locator("#src-name").fill(SOURCE_NAME);
      const dialog = page.getByRole("dialog");
      await selectFirstOption(page, dialog.getByRole("combobox").nth(0));
      await selectFirstOption(page, dialog.getByRole("combobox").nth(1));

      const [createRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/webhook-sources") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create source" }).click(),
      ]);
      const created = (await createRes.json()) as { data: { id: string; path_token: string } };
      sourceId = created.data.id;
      const sourceUrl = `${APP_URL}/api/v1/webhooks/in/${created.data.path_token}`;

      const sheet = page.getByRole("dialog").filter({ hasText: SOURCE_NAME });
      await expect(sheet).toBeVisible();

      const withoutNada = await request.post(sourceUrl, {
        data: { nome: `Controle ${ts}`, telefone: "11987650001" },
      });
      expect(
        withoutNada.status(),
        "controle: fonte recém-criada tem de aceitar envio sem assinatura — " +
          "sem este 200, os 401 abaixo não provam nada",
      ).toBe(200);

      await expect(sheet.getByText("Signature (HMAC)")).toBeVisible();
      await expect(sheet.getByText("Off", { exact: true })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Send test lead" })).toBeEnabled();
      await page.screenshot({ path: path.join(EVIDENCE, "1-assinatura-desligada.png") });

      await sheet.getByRole("button", { name: "Generate secret" }).click();
      await expect(sheet.getByText("Save it now. It won't be shown again.")).toBeVisible();
      await expect(sheet.getByText("On", { exact: true })).toBeVisible();

      const secret = (
        await sheet.locator("code").filter({ hasText: /^[0-9a-f]{64}$/ }).innerText()
      ).trim();
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      await page.screenshot({ path: path.join(EVIDENCE, "2-segredo-uma-vez.png") });

      await expect(sheet.getByRole("button", { name: "Send test lead" })).toBeDisabled();
      await expect(
        sheet.getByText("With the signature on, test from the system that sends the data."),
      ).toBeVisible();

      const body = JSON.stringify({ nome: `Sem assinar ${ts}`, telefone: "11987650002" });
      const withoutSignature = await request.post(sourceUrl, {
        headers: { "Content-Type": "application/json" },
        data: body,
      });
      expect(withoutSignature.status(), "envio sem assinatura tem de ser recusado").toBe(401);

      const signatureWrong = await request.post(sourceUrl, {
        headers: {
          "Content-Type": "application/json",
          "X-Deskcomm-Signature": sign(body, "segredo-que-nao-e-o-da-tela"),
        },
        data: body,
      });
      expect(signatureWrong.status(), "assinatura de outro segredo tem de ser recusada").toBe(401);

      const bodyGood = JSON.stringify({ nome: `Assinado ${ts}`, telefone: "11987650003" });
      const assinado = await request.post(sourceUrl, {
        headers: {
          "Content-Type": "application/json",
          "X-Deskcomm-Signature": sign(bodyGood, secret),
        },
        data: bodyGood,
      });
      expect(
        assinado.status(),
        "o segredo que a TELA mostrou tem de ser o que o servidor confere",
      ).toBe(200);

      await page.keyboard.press("Escape");
      await cardOf(page.getByText(SOURCE_NAME, { exact: true })).click();
      const reopened = page.getByRole("dialog").filter({ hasText: SOURCE_NAME });
      await expect(reopened.getByText("On", { exact: true })).toBeVisible();
      await expect(reopened.getByText(secret)).toHaveCount(0);
      await expect(
        reopened.getByText("Save it now. It won't be shown again."),
      ).toHaveCount(0);
      await page.screenshot({ path: path.join(EVIDENCE, "3-reaberto-sem-valor.png") });

      await reopened.getByRole("button", { name: "Remove secret" }).click();
      await page.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(reopened.getByText("Off", { exact: true })).toBeVisible();

      const afterOfRemoves = await request.post(sourceUrl, {
        data: { nome: `Depois de remover ${ts}`, telefone: "11987650004" },
      });
      expect(
        afterOfRemoves.status(),
        "removida a assinatura, a fonte volta a aceitar envio sem ela",
      ).toBe(200);
      await page.screenshot({ path: path.join(EVIDENCE, "4-assinatura-removida.png") });
    } finally {
      try {
        if (sourceId) {
          await page.goto(`${APP_URL}/app/webhooks`);
          const titulo = page.getByText(SOURCE_NAME, { exact: true });
          const visible = await titulo
            .waitFor({ state: "visible", timeout: 10_000 })
            .then(() => true)
            .catch(() => false);
          if (visible) {
            await cardOf(titulo).click();
            await page.getByRole("button", { name: "Delete source" }).click();
            await page.getByRole("button", { name: "Delete", exact: true }).click();
          }
        }
      } catch (errorOfCleanup) {
        console.error("[cleanup] falhou (não mascara o erro do teste):", errorOfCleanup);
      }
    }
  });
});
