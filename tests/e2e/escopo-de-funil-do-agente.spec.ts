import { execFileSync } from "node:child_process";

import { waitForRevealOnLoads, test, expect, type Browser, type Page } from "./helpers/test";

import { loginAsAdmin, readCredentials, type E2eCredentials } from "./helpers/login-admin";

let creds: E2eCredentials = readCredentials();

test.use({ locale: "pt-BR" });

test.describe.configure({ timeout: 240_000 });

test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ locale: "pt-BR" });
  context.on("page", waitForRevealOnLoads);
  page = await context.newPage();

  creds = await loginAsAdmin(page, creds);

  execFileSync("npx", ["tsx", "scripts/seed-e2e-capabilities.ts"], { stdio: "inherit" });
  creds = readCredentials();
});

test.afterAll(async () => {
  await page?.context().close();
});

function agentOfTeste(): string {
  const id = creds.capacidades?.agent_id;
  if (id === undefined || id === "") {
    throw new Error(
      "`.e2e-creds.json` sem `capacidades.agent_id` — o beforeAll deveria ter semeado. " +
        "Rode `pnpm exec tsx scripts/seed-e2e-capabilities.ts` com o ambiente do e2e.",
    );
  }
  return id;
}

async function openOperation(): Promise<void> {
  await page.goto(`/app/ai/agents/${agentOfTeste()}`);
  await page.getByTestId("papel-operacao").click();
  await expect(page.getByText(/em que neg(ó|o)cios ele pode mexer/i)).toBeVisible({
    timeout: 20_000,
  });
}

test.describe("marking wizard funnels", () => {
  test("appears CLOSED and the screen explains what that means", async () => {
    await openOperation();

    const withoutPipeline = page.getByTestId("agente-sem-funil");
    await expect(withoutPipeline).toBeVisible();
    await expect(withoutPipeline).toContainText(/não mexe em negócio/i);

    await expect(
      page.getByTestId("agente-funis").locator('input[type="checkbox"]').first(),
    ).toBeVisible();

    await page.screenshot({
      path: "evidence/spec-17/scope-closed-is-created.png",
      fullPage: true,
    });
  });

  test("score a SURVIVE funnel when saving and reloading", async () => {
    await openOperation();

    const boxes = page.getByTestId("agente-funis").locator('input[type="checkbox"]');
    const howMany = await boxes.count();
    expect(howMany, "a organização de teste precisa ter funil para marcar").toBeGreaterThan(0);

    await expect(boxes.first()).not.toBeChecked();
    await expect(boxes.first()).toBeEnabled();

    await boxes.first().check();
    await expect(page.getByTestId("agente-sem-funil")).toHaveCount(0);

    await page.getByRole("button", { name: /salvar rascunho/i }).first().click();

    await expect(page.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 30_000 });
    await openOperation();

    const after = page.getByTestId("agente-funis").locator('input[type="checkbox"]');
    await expect(after.first(), "a marcação não sobreviveu ao reload").toBeChecked({
      timeout: 20_000,
    });

    await page.screenshot({
      path: "evidence/spec-17/scope-survives-on-reload.png",
      fullPage: true,
    });
  });
});
