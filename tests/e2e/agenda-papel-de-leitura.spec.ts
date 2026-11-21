import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const ESPERA = 30_000;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/triagem-17set-37-agenda");

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string };
}

function lerCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  }
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

/** Login por senha. `viewer` e `agent` do seed não têm MFA — o admin tem, e não é o ator aqui. */
async function entrar(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: ESPERA });
}

test.describe.configure({ mode: "serial" });

test("quem só lê abre a Agenda e não encontra nenhuma porta de escrita", async ({ page }) => {
  const creds = lerCreds();
  const viewer = creds.users.viewer;
  if (!viewer) throw new Error(".e2e-creds.json sem o usuário `viewer`");

  await entrar(page, viewer.email, creds.password);
  await page.goto("/app/agenda");

  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: ESPERA });
  await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();

  // PRIMEIRA PORTA — o botão do cabeçalho.
  await expect(
    page.getByTestId("novo-agendamento"),
    'o papel de leitura recebeu "Novo agendamento" — o clique dele termina em 403',
  ).toHaveCount(0);

  await expect(
    page.getByTestId("motivo-novo-agendamento"),
    "sem botão na tela, o motivo do botão desabilitado ficou falando sozinho",
  ).toHaveCount(0);

  await expect(
    page.locator('[data-testid^="bloco-"]'),
    "a grade continuou clicável para quem só lê — cada bloco é um POST que vai virar 403",
  ).toHaveCount(0);

  // O comentário que já foi texto de produto.
  await expect(
    page.getByText("PRIMEIRA PORTA"),
    "um comentário do código vazou para a tela do usuário",
  ).toHaveCount(0);
  const corpo = (await page.locator("body").innerText()).toUpperCase();
  expect(corpo.includes("PRIMEIRA PORTA"), "“PRIMEIRA PORTA” está no texto da página").toBe(false);

  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByTestId("tela-agenda")).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCIA, "1013-agenda-papel-de-leitura.png"), fullPage: true });
});

test("o atendente abre a MESMA tela e as portas estão lá — o controle do caso acima", async ({
  page,
}) => {
  const creds = lerCreds();
  const agente = creds.users.agent;
  if (!agente) throw new Error(".e2e-creds.json sem o usuário `agent`");

  await entrar(page, agente.email, creds.password);
  await page.goto("/app/agenda");

  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: ESPERA });
  await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();

  await expect(
    page.getByTestId("novo-agendamento"),
    "o piso da rota é `agent` e o atendente ficou sem o botão — o gate passou do ponto",
  ).toBeVisible({ timeout: ESPERA });

  const blocos = await page.locator('[data-testid^="bloco-"]').count();
  expect(
    blocos,
    "a grade não montou blocos nem para o atendente — a contagem zero do viewer " +
      "mediria a ausência de tipo de agendamento, não o papel",
  ).toBeGreaterThan(0);

  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByTestId("tela-agenda")).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCIA, "1013-agenda-papel-de-atendente.png"), fullPage: true });
});
