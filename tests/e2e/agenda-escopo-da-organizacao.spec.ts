import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

const root = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 150_000 });

interface twoOrgs {
  org_a_id: string;
  org_b_id: string;
  org_b_nome: string;
  tipo_a: { slug: string; nome: string; id: string };
  tipo_b: { slug: string; nome: string; id: string };
}

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  duas_orgs?: twoOrgs;
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.duas_orgs) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-duas-organizacoes.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  if (!c.duas_orgs) throw new Error("o seed rodou e não gravou o bloco `duas_orgs`");
  return c;
}

async function signIn(page: import("@playwright/test").Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function typesoffered(page: import("@playwright/test").Page): Promise<string[]> {
  await page.goto("/app/agenda");
  await page.getByRole("button", { name: /Novo agendamento/i }).click();
  const list = page.getByTestId("tipos-de-agendamento");
  await expect(list, "o painel de marcação não ofereceu tipo nenhum").toBeVisible({ timeout: 20_000 });
  const texts = await list.getByRole("button").allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden({ timeout: 10_000 });
  return texts.map((t) => t.split("\n")[0]!.replace(/\d+\s*min$/i, "").trim());
}

async function switchTo(page: import("@playwright/test").Page, orgId: string, name: string) {
  await page.getByTestId("tenant-switcher").click();
  await page.getByTestId(`tenant-switcher-item-${orgId}`).click();
  if (name) {
    const selector = page.getByTestId("tenant-switcher");
    await expect(selector, `a troca para "${name}" não terminou`).toBeEnabled({ timeout: 60_000 });
    await expect(selector, `a troca para "${name}" não pegou`).toContainText(name, { timeout: 20_000 });
  }
}

test("member of two organizations sees only the types of the active organization in the Agenda", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  const d = credentialsLocal1.duas_orgs as twoOrgs;
  await signIn(page, credentialsLocal1);

  await switchTo(page, d.org_a_id, "");
  const naorg = await typesoffered(page);
  expect(naorg, `a Agenda da org A não ofereceu "${d.tipo_a.nome}"`).toContain(d.tipo_a.nome);
  expect(
    naorg,
    `a Agenda da org A ofereceu "${d.tipo_b.nome}", que é da OUTRA organização — ` +
      "é exatamente o defeito da v1.7.0: a consulta confiava na RLS, que é piso e não escopo.",
  ).not.toContain(d.tipo_b.nome);

  await switchTo(page, d.org_b_id, d.org_b_nome);
  const naorgB = await typesoffered(page);
  expect(naorgB, `troquei para a org B e "${d.tipo_b.nome}" não apareceu`).toContain(d.tipo_b.nome);
  expect(
    naorgB,
    `a Agenda da org B ofereceu "${d.tipo_a.nome}", que ficou para trás na troca`,
  ).not.toContain(d.tipo_a.nome);

  await page.screenshot({ path: "evidence/calendario/d4-agenda-escopo-org-b.png", fullPage: true });
});
