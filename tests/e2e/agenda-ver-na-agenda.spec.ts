import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { escolherUltimoDiaCheio } from "./helpers/agenda-semana-integra";

const root = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 180_000 });

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  const c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) throw new Error(".e2e-creds.json sem o bloco `agenda` — rode `scripts/seed-e2e-agenda.ts`");
  return c;
}

async function signIn(page: Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test("bookmark, click 'View in calendar', and FIND the appointment in the grid", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, credentialsLocal1);

  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Novo agendamento/i }).click();
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^${credentialsLocal1.agenda!.tipo_nome}`) }).click();

  await escolherUltimoDiaCheio(page);

  const schedule = page.locator('[data-testid^="horario-"]').first();
  await expect(schedule, "o dia foi escolhido e não veio horário nenhum").toBeVisible({ timeout: 15_000 });
  await schedule.click();

  await expect(page.getByTestId("confirmacao")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("confirmar-marcacao").click();

  const seeNacalendar = page.getByTestId("ver-na-agenda");
  await expect(seeNacalendar, "marquei e a confirmação não apareceu").toBeVisible({ timeout: 20_000 });

  await seeNacalendar.click();

  await expect(
    page.getByTestId("painel-de-marcacao"),
    "cliquei em 'Ver na agenda' e o painel continuou aberto por cima da grade",
  ).toBeHidden({ timeout: 15_000 });

  await expect(
    page.getByText(credentialsLocal1.agenda!.tipo_nome, { exact: false }).first(),
    "a grade não mostra o compromisso recém-marcado — o botão fechou o painel e " +
      "deixou a grade na semana corrente, que é o mesmo 'nada acontece' com um passo a mais",
  ).toBeVisible({ timeout: 20_000 });

  await page.screenshot({ path: "evidence/calendario/d2-ver-na-agenda.png", fullPage: false });
});
