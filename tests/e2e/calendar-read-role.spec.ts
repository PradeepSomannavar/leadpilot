import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const wait = 30_000;
const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/triagem-17set-37-agenda");

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string };
}

function readcredentials(): credentials {
  if (!fs.existsSync(CREDSPATH)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  }
  let c = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-calendar.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: wait });
}

test.describe.configure({ mode: "serial" });

test("those who only read open the Agenda and find no writing port", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  const viewer = credentialsLocal1.users.viewer;
  if (!viewer) throw new Error(".e2e-creds.json sem o usuário `viewer`");

  await signIn(page, viewer.email, credentialsLocal1.password);
  await page.goto("/app/agenda");

  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: wait });
  await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();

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

  await expect(
    page.getByText("PRIMEIRA PORTA"),
    "um comentário do código vazou para a tela do usuário",
  ).toHaveCount(0);
  const body = (await page.locator("body").innerText()).toUpperCase();
  expect(body.includes("PRIMEIRA PORTA"), "“PRIMEIRA PORTA” está no texto da página").toBe(false);

  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByTestId("tela-agenda")).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "1013-agenda-papel-de-leitura.png"), fullPage: true });
});

test("the attendant opens the SAME screen and the doors are there — the case control above", async ({
  page,
}) => {
  const credentialsLocal1 = readcredentials();
  const agent = credentialsLocal1.users.agent;
  if (!agent) throw new Error(".e2e-creds.json sem o usuário `agent`");

  await signIn(page, agent.email, credentialsLocal1.password);
  await page.goto("/app/agenda");

  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: wait });
  await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();

  await expect(
    page.getByTestId("novo-agendamento"),
    "o piso da rota é `agent` e o atendente ficou sem o botão — o gate passou do ponto",
  ).toBeVisible({ timeout: wait });

  const blocks = await page.locator('[data-testid^="bloco-"]').count();
  expect(
    blocks,
    "a grade não montou blocos nem para o atendente — a contagem zero do viewer " +
      "mediria a ausência de tipo de agendamento, não o papel",
  ).toBeGreaterThan(0);

  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByTestId("tela-agenda")).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "1013-agenda-papel-de-atendente.png"), fullPage: true });
});
