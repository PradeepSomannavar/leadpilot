import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

import { escolherDiaDesenhado, irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const root = path.resolve(__dirname, "../..");

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

async function signIn(page: import("@playwright/test").Page, credentialsLocal1: credentials): Promise<string[]> {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
  return irParaASemanaSeguinte(page);
}

async function markOne(
  page: import("@playwright/test").Page,
  typename: string,
  days: readonly string[],
): Promise<string> {
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: new RegExp(`^${typename}`) }).click();
  await escolherDiaDesenhado(page, days);
  const schedule = page.locator('[data-testid^="horario-"]').first();
  await expect(schedule).toBeVisible({ timeout: 15_000 });
  const label = (await schedule.getAttribute("data-testid"))!.replace("horario-", "");
  await schedule.click();
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  return label;
}

test.describe.configure({ timeout: 120_000 });

test("cancel via the screen: the reason is required, and the appointment will be canceled in the next", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  if (!credentialsLocal1.agenda) throw new Error("sem bloco agenda");
  const daysDaweek = await signIn(page, credentialsLocal1);
  await markOne(page, credentialsLocal1.agenda.tipo_nome, daysDaweek);

  const history = page.getByTestId("historico-da-agenda");
  const cancelarbutton = history.getByRole("button", { name: /^Cancelar$/ }).first();

  await expect(
    cancelarbutton,
    "o botão nasceu DESABILITADO — é o estado que existia antes da fiação, com " +
      "`disabled={!onCancelar}` e nenhuma callback passada",
  ).toBeEnabled({ timeout: 15_000 });

  const beforeCancesides = await history.getByRole("tab", { name: /Cancelados/ }).textContent();

  await cancelarbutton.click();
  await expect(page.getByTestId("painel-de-cancelamento")).toBeVisible({ timeout: 10_000 });

  const confirm = page.getByTestId("confirmar-cancelamento");
  await expect(confirm, "aceitou confirmar sem motivo — a rota devolveria 422").toBeDisabled();
  await page.getByTestId("motivo-do-cancelamento").fill("ab");
  await expect(confirm, "dois caracteres passam, e a rota exige três").toBeDisabled();

  await page.getByTestId("motivo-do-cancelamento").fill("o paciente pediu por telefone");
  await expect(confirm).toBeEnabled();

  await confirm.click();

  await expect
    .poll(async () => history.getByRole("tab", { name: /Cancelados/ }).textContent(), {
      timeout: 20_000,
      message: "a aba Cancelados não mudou — a tela não repintou depois do DELETE",
    })
    .not.toBe(beforeCancesides);
});

test("reschedule via screen: the panel opens in reschedule mode and the time changes", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  if (!credentialsLocal1.agenda) throw new Error("sem bloco agenda");
  const daysDaweek = await signIn(page, credentialsLocal1);
  const labelOriginal = await markOne(page, credentialsLocal1.agenda.tipo_nome, daysDaweek);

  const history = page.getByTestId("historico-da-agenda");
  const rebrandrbutton = history.getByRole("button", { name: /^Remarcar$/ }).first();
  await expect(
    rebrandrbutton,
    "o botão nasceu DESABILITADO — mesmo defeito do Cancelar",
  ).toBeEnabled({ timeout: 15_000 });

  await rebrandrbutton.click();

  await expect(page.getByRole("heading", { name: /Remarcar agendamento/ })).toBeVisible({
    timeout: 10_000,
  });

  await escolherDiaDesenhado(page, daysDaweek);

  const other = page.locator(`[data-testid^="horario-"]:not([data-testid="horario-${labelOriginal}"])`).first();
  await expect(other, "só havia um horário livre — o cenário não distingue remarcar de repetir").toBeVisible({
    timeout: 15_000,
  });
  const labelnew = (await other.getAttribute("data-testid"))!.replace("horario-", "");
  expect(labelnew).not.toBe(labelOriginal);
  await other.click();
  await page.getByTestId("confirmar-marcacao").click();

  await expect
    .poll(async () => (await history.textContent()) ?? "", {
      timeout: 20_000,
      message: "o histórico não passou a mostrar o horário novo",
    })
    .toContain(labelnew);
});
