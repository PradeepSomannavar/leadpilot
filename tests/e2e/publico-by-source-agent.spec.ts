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

async function openAgent(): Promise<void> {
  await page.goto(`/app/ai/agents/${agentOfTeste()}`);
  await expect(page.getByText("Agent audience")).toBeVisible({ timeout: 20_000 });
}

const notAnswer = () => page.locator("#exclude_sources");
const answerOnly = () => page.locator("#include_sources");

async function fotografarLists(path: string): Promise<void> {
  await answerOnly().scrollIntoViewIfNeeded();
  const a = await answerOnly().boundingBox();
  const b = await notAnswer().boundingBox();
  if (a === null || b === null) throw new Error("listas de origem sem caixa medida");
  const scroll = await page.evaluate(() => window.scrollY);
  const x = Math.max(0, Math.min(a.x, b.x) - 24);
  const y = Math.max(0, Math.min(a.y, b.y) + scroll - 80);
  const width = Math.max(a.x + a.width, b.x + b.width) - x + 24;
  const height = Math.max(a.y + a.height, b.y + b.height) + scroll - y + 60;
  await page.screenshot({ path: path, fullPage: true, clip: { x, y, width: width, height: height } });
}

async function saveDraft(): Promise<void> {
  await page.getByRole("button", { name: /salvar rascunho/i }).first().click();
  await expect(page.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 30_000 });
}

test.describe("agent's audience by origin", () => {
  test("both lists appear, with Prospecting between the origins", async () => {
    await openAgent();

    await expect(page.getByText("Only serve those who came from these sources")).toBeVisible();
    await expect(page.getByText("Don't serve those who came from these sources")).toBeVisible();

    const prospecting = notAnswer().getByRole("checkbox", { name: "Prospecting" });
    await expect(prospecting).toBeVisible();
    await expect(prospecting).toBeEnabled();
    await expect(prospecting).not.toBeChecked();

    await fotografarLists("evidence/publico-por-origem/listas-de-origem.png");
  });

  test("mark Prospecting in Do not answer SURVIVE when saving and reloading", async () => {
    await openAgent();

    await notAnswer().getByRole("checkbox", { name: "Prospecting" }).check();
    await saveDraft();

    await openAgent();
    await expect(
      notAnswer().getByRole("checkbox", { name: "Prospecting" }),
      "a marcação de origem não sobreviveu ao reload",
    ).toBeChecked({ timeout: 20_000 });
    await expect(
      answerOnly().getByRole("checkbox", { name: "Prospecting" }),
      "a exclusão vazou para a lista de inclusão",
    ).not.toBeChecked();

    await fotografarLists("evidence/publico-por-origem/prospeccao-sobrevive-ao-reload.png");

    await notAnswer().getByRole("checkbox", { name: "Prospecting" }).uncheck();
    await saveDraft();
  });
});
