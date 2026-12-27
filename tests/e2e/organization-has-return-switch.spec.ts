import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const ROOT = path.resolve(__dirname, "../..");

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  funis?: { segunda_org_id: string };
  duas_orgs?: { org_a_id: string };
}

function readCreds(): Creds {
  const p = path.join(ROOT, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.funis || !c.duas_orgs) {
    if (!c.duas_orgs) execFileSync("npx", ["tsx", "scripts/seed-e2e-two-organizations.ts"], { stdio: "inherit" });
    if (!c.funis) execFileSync("npx", ["tsx", "scripts/seed-e2e-pipelines.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  if (!c.funis?.segunda_org_id) throw new Error("o seed de funis não gravou `funis.segunda_org_id`");
  if (!c.duas_orgs?.org_a_id) throw new Error("o seed de duas orgs não gravou `duas_orgs.org_a_id`");
  return c;
}

async function signIn(page: Page, creds: Creds) {
  const user = creds.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test.describe.configure({ timeout: 150_000 });

test("switching to an unconfigured organization takes you to the wizard — and you can go back", async ({ page }) => {
  const creds = readCreds();
  const withoutOnboarding = creds.funis!.segunda_org_id;
  const org = creds.duas_orgs!.org_a_id;

  await signIn(page, creds);
  await page.goto("/app/inbox");

  const selector = page.getByTestId("tenant-switcher");
  await expect(selector).toBeVisible({ timeout: 20_000 });
  await selector.click();
  await page.getByTestId(`tenant-switcher-item-${org}`).click();
  await expect(selector).toBeEnabled({ timeout: 60_000 });
  const nameOfOrg = (await selector.textContent())!.trim();
  expect(nameOfOrg.length, "o seletor não anuncia o nome da organização ativa").toBeGreaterThan(0);

  await selector.click();
  await page.getByTestId(`tenant-switcher-item-${withoutOnboarding}`).click();

  try {
    await page.waitForURL(/\/onboarding/, { timeout: 60_000 });
  } catch (error) {
    throw new Error(
      `troquei para a organização ${withoutOnboarding} e o produto NÃO mandou para o wizard ` +
        `(fiquei em ${page.url()}). O caso precisa de uma organização SEM \`onboarded_at\`, e ` +
        "quem garante isso é `scripts/seed-e2e-pipelines.ts` — se aquele seed parou de zerar o " +
        `campo na org que reencontra, é aqui que aparece.\n\n${(error as Error).message}`,
    );
  }
  await expect(
    page.getByTestId("tenant-switcher"),
    "o seletor de organização sobreviveu ao redirect — se ele está aqui, este caso perdeu o objeto",
  ).toHaveCount(0);

  const saida = page.getByTestId("sair-do-onboarding");
  await expect(
    saida,
    "o wizard não oferece caminho de volta — quem trocou de organização por engano fica preso aqui",
  ).toBeVisible({ timeout: 15_000 });

  await saida.click();
  const item = page.getByTestId(`sair-do-onboarding-item-${org}`);
  if ((await item.count()) > 0) await item.click();

  await page.waitForURL(/\/app(\/|$)/, { timeout: 60_000 });
  const selectorOfReturns = page.getByTestId("tenant-switcher");
  await expect(selectorOfReturns, "voltei para o produto e o seletor não reapareceu").toBeVisible({
    timeout: 20_000,
  });
  await expect(selectorOfReturns).toBeEnabled({ timeout: 60_000 });
  await expect(
    selectorOfReturns,
    `a volta não trouxe para "${nameOfOrg}" — trocou de lugar, não desfez a troca`,
  ).toContainText(nameOfOrg, { timeout: 20_000 });

  await page.screenshot({ path: "evidence/onboarding/org-has-return-switch.png" });
});
