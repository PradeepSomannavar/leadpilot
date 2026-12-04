import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { aguardarGradeHidratada } from "./helpers/agenda-semana-integra";

test.use({ timezoneId: "America/Sao_Paulo" });

const root = path.resolve(__dirname, "../..");

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p))
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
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

test("in the living agenda, the gate passes — and at no discernible cost", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });

  await aguardarGradeHidratada(page);
});

test("without application JavaScript, the gate FAILS instead of measuring the server's HTML", async ({
  page,
}) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);

  await page.route("**/_next/static/chunks/**", (route) => route.abort());

  await page.goto("/app/agenda");

  await expect(
    page.locator('[data-testid^="coluna-dia-"]').first(),
    "a sabotagem deixou a página SEM colunas — então o caso abaixo reprovaria por " +
      "ausência de grade, não por ausência de hidratação, e não mediria o portão",
  ).toBeAttached({ timeout: 25_000 });

  await expect(aguardarGradeHidratada(page, 4_000)).rejects.toThrow(/não hidratou/i);
});
