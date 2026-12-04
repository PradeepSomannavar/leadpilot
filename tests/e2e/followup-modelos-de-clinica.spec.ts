import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

test.describe("follow-ups · ready-made clinic templates", () => {
  test("manager installs a model and falls into the constructor with the designed flow", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto("/app/ai/followups");
    await expect(page.getByRole("heading", { name: "Follow-ups" })).toBeVisible();

    await page.getByRole("button", { name: /Começar de um modelo/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Ready-made templates")).toBeVisible();

    for (const journey of ["Consultation", "Exam", "Surgery", "Missing"]) {
      await expect(dialog.getByText(journey, { exact: true }).first()).toBeVisible();
    }
    const cardOfMissing = dialog.getByTestId("modelo-clinica-falta-remarcar");
    await expect(cardOfMissing).toContainText("messages, if no one replies");
    await expect(cardOfMissing).toContainText("follows up for");
    await expect(cardOfMissing).toContainText("Triggers when");
    await expect(dialog).toContainText(/Publicar/);
    await expect(dialog).toContainText(/agente/i);
    await page.screenshot({
      path: "test-results/followup-modelos-01-galeria.png",
      fullPage: true,
    });

    const alreadyInstalled = await cardOfMissing.getByText("Already installed").isVisible();

    if (!alreadyInstalled) {
      await cardOfMissing.getByRole("button", { name: "Install" }).click();
      await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]{36}/);
      await page.screenshot({
        path: "test-results/followup-modelos-02-construtor.png",
        fullPage: true,
      });

      await expect(page.getByText("Oferece outra data").first()).toBeVisible();

      await page.goto("/app/ai/followups");
    }

    const cardInList = page.locator("li", { hasText: "Falta · remarcar quem não veio" });
    await expect(cardInList).toBeVisible();
    await expect(cardInList.getByText("Draft", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: /Começar de um modelo/i }).click();
    await expect(
      page.getByTestId("modelo-clinica-falta-remarcar").getByText("Already installed"),
    ).toBeVisible();
    await page.screenshot({
      path: "test-results/followup-modelos-03-ja-instalado.png",
      fullPage: true,
    });
  });

  test("step model does not install without step chosen", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto("/app/ai/followups");

    await page.getByRole("button", { name: /Começar de um modelo/i }).click();
    const cardOfExam = page.getByTestId("modelo-clinica-exame-marcar");

    await expect(cardOfExam.getByRole("button", { name: "Install" })).toBeDisabled();
    await expect(cardOfExam.getByText("Pipeline stage that triggers")).toBeVisible();
    await page.screenshot({
      path: "test-results/followup-modelos-04-etapa-obrigatoria.png",
      fullPage: true,
    });
  });

  test("viewer does not see the model gallery (RBAC)", async ({ page }) => {
    await login(page, creds.users.viewer!.email);
    await page.goto("/app/ai/followups");
    await expect(page.getByRole("heading", { name: "Follow-ups" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Começar de um modelo/i })).toHaveCount(0);
  });
});
