import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/notificacoes-sem-chaves");

interface Creds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

let creds: Creds;

const ROLE_WITHOUT_MFA = "agent";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

test.describe("Notifications — the screen tells the truth about this installation", () => {
  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(() => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  });

  test("without the VAPID pair, the screen tells you what’s missing and what to do — and it doesn’t stay silent", async ({
    page,
  }) => {
    const who = creds.users[ROLE_WITHOUT_MFA]!;
    await login(page, who.email, creds.password);

    const cfg = await page.request.get("/api/v1/notifications/push");
    expect(cfg.ok(), "GET /api/v1/notifications/push respondeu").toBeTruthy();
    const body = (await cfg.json()) as { data?: { enabled?: boolean } };
    expect(
      body.data?.enabled,
      "este spec descreve a instalação SEM VAPID; se o ambiente passou a tê-lo, " +
        "mova-o para o outro estado em vez de deixá-lo verde dizendo o contrário",
    ).toBe(false);

    await page.goto("/app/settings/notifications");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();

    const notice = page.getByTestId("push-status-faltando-chaves");
    await expect(notice).toBeVisible();
    await expect(page.getByTestId("push-status-pronto")).toHaveCount(0);

    await expect(notice).toContainText(/só aparecem com o site aberto/i);

    await expect(notice).toContainText("npx web-push generate-vapid-keys");
    await expect(notice).toContainText("VAPID_PUBLIC_KEY");
    await expect(notice).toContainText("VAPID_PRIVATE_KEY");
    await expect(notice).toContainText(/\.env/);

    await capture(page, "01-aviso-sem-chaves");
  });

  test("without VAPID the screen keeps control of Push and explains why it is stuck", async ({
    page,
  }) => {
    const who = creds.users[ROLE_WITHOUT_MFA]!;
    await login(page, who.email, creds.password);
    await page.goto("/app/settings/notifications");

    const rowMessage = page.getByRole("row", { name: /Nova mensagem/i });
    const switchPush = rowMessage.getByRole("switch", { name: /via push/i });

    await expect(switchPush).toBeVisible();

    await expect(
      rowMessage,
      "o Push está travado pelo navegador e a tela não explica o motivo",
    ).toContainText(/navegador bloqueou as notificações/i);

    await expect(page.getByTestId("push-status-faltando-chaves")).toBeVisible();

    await capture(page, "02-controle-presente-com-motivo");
  });
});
