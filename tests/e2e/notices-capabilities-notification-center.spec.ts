import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/ia-360-w3");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
}

let creds: Creds;

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

test.describe("Notice center — the service that left without the tools", () => {
  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(() => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  });

  test("the warning appears, in Portuguese, with the technical reason next to", async ({ page }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/ai/inbox");

    await expect(page.getByRole("heading", { name: "Notification center" })).toBeVisible({
      timeout: 30_000,
    });

    const notice = page.getByText("A conversation ended without the tools you turned on").first();
    await expect(
      notice,
      "kind sem rótulo cairia no genérico 'Aviso do assistente' — o item existiria e não diria nada",
    ).toBeVisible({ timeout: 30_000 });

    const card = page
      .getByTestId("inbox-item")
      .filter({ hasText: "Um atendimento saiu sem as ferramentas" })
      .first();
    await expect(card.getByText("crítico", { exact: false }).first()).toBeVisible();

    await expect(
      page.getByText(/ephemeral_token_insert_failed/).first(),
      "sem o motivo técnico o aviso avisa e não ajuda a consertar",
    ).toBeVisible();

    await expect(page.getByText(/A conversa não foi interrompida/).first()).toBeVisible();

    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({
      path: path.join(EVIDENCE, "06-central-de-avisos-capacidades.png"),
      fullPage: true,
    });
  });

  test("the warning is actionable: it can be resolved and it is removed from the open list", async ({ page }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/ai/inbox");

    const notice = page.getByText("A conversation ended without the tools you turned on").first();
    await expect(notice).toBeVisible({ timeout: 30_000 });

    const card = page
      .getByTestId("inbox-item")
      .filter({ hasText: "Um atendimento saiu sem as ferramentas" })
      .first();
    await card.getByRole("button", { name: /Marcar resolvido/i }).click();

    await expect(
      page.getByText("A conversation ended without the tools you turned on"),
    ).toHaveCount(0, { timeout: 30_000 });

    await page.screenshot({
      path: path.join(EVIDENCE, "07-central-aviso-resolvido.png"),
      fullPage: true,
    });
  });
});
