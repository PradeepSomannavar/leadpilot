import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence/ia-360-w3");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
}

let creds: Creds;

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

test.describe("Central de avisos — o atendimento que saiu sem as ferramentas", () => {
  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(() => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  });

  test("o aviso aparece, em português de gente, com o motivo técnico junto", async ({ page }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/ai/inbox");

    await expect(page.getByRole("heading", { name: "Notification center" })).toBeVisible({
      timeout: 30_000,
    });

    const aviso = page.getByText("A conversation ended without the tools you turned on").first();
    await expect(
      aviso,
      "kind sem rótulo cairia no genérico 'Aviso do assistente' — o item existiria e não diria nada",
    ).toBeVisible({ timeout: 30_000 });

    // (2) A SEVERIDADE. Atender sem as capacidades configuradas não é recado
    // informativo: o cliente foi atendido a menos e ninguém decidiu isso.
    const cartao = page
      .getByTestId("inbox-item")
      .filter({ hasText: "Um atendimento saiu sem as ferramentas" })
      .first();
    await expect(cartao.getByText("crítico", { exact: false }).first()).toBeVisible();

    // (3) O MOTIVO TÉCNICO no corpo — quem for investigar precisa dele, e ele
    // não pode estar no lugar do rótulo.
    await expect(
      page.getByText(/ephemeral_token_insert_failed/).first(),
      "sem o motivo técnico o aviso avisa e não ajuda a consertar",
    ).toBeVisible();

    // (4) E a frase que explica ao dono do negócio o que NÃO aconteceu: a
    // conversa do cliente não foi interrompida.
    await expect(page.getByText(/A conversa não foi interrompida/).first()).toBeVisible();

    fs.mkdirSync(EVIDENCIA, { recursive: true });
    await page.screenshot({
      path: path.join(EVIDENCIA, "06-central-de-avisos-capacidades.png"),
      fullPage: true,
    });
  });

  test("o aviso é acionável: dá para resolver e ele sai da lista de abertos", async ({ page }) => {
    // Aviso que não some depois de tratado vira ruído permanente, e ruído
    // permanente é a forma mais rápida de a Central deixar de ser lida.
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/ai/inbox");

    const aviso = page.getByText("A conversation ended without the tools you turned on").first();
    await expect(aviso).toBeVisible({ timeout: 30_000 });

    const cartao = page
      .getByTestId("inbox-item")
      .filter({ hasText: "Um atendimento saiu sem as ferramentas" })
      .first();
    // O rótulo é lido da tela, não inventado: se ele mudar, o teste reprova —
    // é a palavra que o atendente vê.
    await cartao.getByRole("button", { name: /Marcar resolvido/i }).click();

    await expect(
      page.getByText("A conversation ended without the tools you turned on"),
    ).toHaveCount(0, { timeout: 30_000 });

    await page.screenshot({
      path: path.join(EVIDENCIA, "07-central-aviso-resolvido.png"),
      fullPage: true,
    });
  });
});
