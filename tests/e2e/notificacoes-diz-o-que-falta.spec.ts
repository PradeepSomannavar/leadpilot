import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence/notificacoes-sem-chaves");

interface Creds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

let creds: Creds;

const PAPEL_SEM_MFA = "agent";

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

test.describe("Notificações — a tela conta a verdade sobre esta instalação", () => {
  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(() => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  });

  test("sem o par VAPID, a tela diz o que falta e o que fazer — e não fica muda", async ({
    page,
  }) => {
    const quem = creds.users[PAPEL_SEM_MFA]!;
    await login(page, quem.email, creds.password);

    const cfg = await page.request.get("/api/v1/notifications/push");
    expect(cfg.ok(), "GET /api/v1/notifications/push respondeu").toBeTruthy();
    const corpo = (await cfg.json()) as { data?: { enabled?: boolean } };
    expect(
      corpo.data?.enabled,
      "este spec descreve a instalação SEM VAPID; se o ambiente passou a tê-lo, " +
        "mova-o para o outro estado em vez de deixá-lo verde dizendo o contrário",
    ).toBe(false);

    await page.goto("/app/settings/notifications");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();

    // 1 · O aviso do estado certo aparece, e o do outro estado NÃO.
    const aviso = page.getByTestId("push-status-faltando-chaves");
    await expect(aviso).toBeVisible();
    await expect(page.getByTestId("push-status-pronto")).toHaveCount(0);

    // 2 · Ele diz o LIMITE em português, não em jargão de variável.
    await expect(aviso).toContainText(/só aparecem com o site aberto/i);

    await expect(aviso).toContainText("npx web-push generate-vapid-keys");
    await expect(aviso).toContainText("VAPID_PUBLIC_KEY");
    await expect(aviso).toContainText("VAPID_PRIVATE_KEY");
    await expect(aviso).toContainText(/\.env/);

    await captura(page, "01-aviso-sem-chaves");
  });

  test("sem VAPID a tela mantém o controle de Push e explica por que ele está travado", async ({
    page,
  }) => {
    const quem = creds.users[PAPEL_SEM_MFA]!;
    await login(page, quem.email, creds.password);
    await page.goto("/app/settings/notifications");

    const linhaMensagem = page.getByRole("row", { name: /Nova mensagem/i });
    const interruptorPush = linhaMensagem.getByRole("switch", { name: /via push/i });

    // 1 · O controle não sumiu da tela por falta de VAPID.
    await expect(interruptorPush).toBeVisible();

    await expect(
      linhaMensagem,
      "o Push está travado pelo navegador e a tela não explica o motivo",
    ).toContainText(/navegador bloqueou as notificações/i);

    await expect(page.getByTestId("push-status-faltando-chaves")).toBeVisible();

    await captura(page, "02-controle-presente-com-motivo");
  });
});
