import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA_ARQUIVO ??
  path.join(process.cwd(), "evidence/funil-arquivado-volta");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;
const SUFFIX = `${Date.now()}`.slice(-7);
const PREFIX = "Arquivo E2E";

const RETURNS = `${PREFIX} ${SUFFIX} de volta`;
const VIVO = `${PREFIX} ${SUFFIX} em uso`;
const DESCARTAVEL = `${PREFIX} ${SUFFIX} descartavel`;
const INVISIBLE = `${PREFIX} ${SUFFIX} invisivel`;

const ids = new Map<string, string>();

function idOf(name: string): string {
  const id = ids.get(name);
  if (!id) throw new Error(`fixture «${name}» não foi semeada`);
  return id;
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });

async function irToPipelines(page: Page): Promise<void> {
  await sidebar(page).getByRole("link", { name: "Pipelines", exact: true }).click();
  await page.waitForURL(/\/app\/kanban/);
  await expect(page.getByRole("heading", { name: "Pipelines", level: 1 })).toBeVisible();
}

function rowLive(page: Page, name: string): Locator {
  return page.locator('li[data-testid^="funil-"]').filter({ hasText: name });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function appearOfTruth(target: Locator, context: string): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const m = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return {
      largura: r.width,
      altura: r.height,
      visibilidade: s.visibility,
      viewport: document.documentElement.clientWidth,
      direita: r.right,
    };
  });
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(
    path.join(EVIDENCE, `medidas-${context.replace(/\W+/g, "-")}.json`),
    JSON.stringify(m, null, 2),
  );
  expect(m.altura, `${context}: altura ZERO — presente no DOM e invisível na tela`).toBeGreaterThan(
    0,
  );
  expect(m.largura, `${context}: largura ZERO`).toBeGreaterThan(0);
  expect(m.visibilidade, `${context}: visibility computado`).toBe("visible");
  expect(m.direita, `${context}: desenhado fora da janela`).toBeLessThanOrEqual(m.viewport + 1);
}

async function destinationsOffered(page: Page): Promise<string[]> {
  await page.getByTestId("abrir-importar-leads").click();
  const dialog = page.getByRole("dialog", { name: "Import leads from a spreadsheet" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Destination pipeline").click();
  const options = page.getByRole("option");
  await expect(options.first()).toBeVisible();
  const names = await options.allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Import leads from a spreadsheet", includeHidden: true }),
  ).toHaveCount(0);
  return names.map((n) => n.trim());
}

async function seed(name: string, suffixOfSlug: string, archived: boolean): Promise<void> {
  const { data: date, error } = await admin
    .from("crm_pipelines")
    .insert({
      organization_id: creds.org_id,
      name: name,
      slug: `arq-e2e-${suffixOfSlug}-${SUFFIX}`,
      is_archived: archived,
    })
    .select("id")
    .single();
  if (error) throw new Error(`fixture «${name}»: ${error.message}`);
  ids.set(name, (date as { id: string }).id);
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("name", `${PREFIX} %`);
  const alvos = ((date ?? []) as { id: string }[]).map((p) => p.id);
  if (alvos.length === 0) return;
  await admin.from("crm_lead_activities").delete().in("pipeline_id", alvos);
  await admin.from("crm_leads").delete().in("pipeline_id", alvos);
  await admin.from("crm_stages").delete().in("pipeline_id", alvos);
  await admin.from("crm_pipelines").delete().in("id", alvos);
}

test.describe.configure({ timeout: 240_000 });

test.beforeAll(async () => {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!creds.users?.manager || !creds.users?.agent) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  await cleanFixtures();

  await seed(VIVO, "vivo", false);
  await seed(DESCARTAVEL, "desc", false);
  await seed(RETURNS, "volta", true);
  await seed(INVISIBLE, "invis", true);
});

test.afterAll(async () => {
  await cleanFixtures();
});

test("the drawer is born closed, shows the archived content that does not leak to the living, and returns it to the list", async ({
  page,
}) => {
  await login(page, creds.users.manager!.email, creds.password);
  await irToPipelines(page);

  await expect(rowLive(page, RETURNS)).toHaveCount(0);
  await expect(rowLive(page, VIVO)).toBeVisible();

  const destinations = await destinationsOffered(page);
  expect(destinations, "o seletor não abriu — a asserção seguinte seria vácuo").not.toHaveLength(0);
  expect(destinations, "funil arquivado oferecido como destino de importação").not.toContain(RETURNS);
  expect(destinations, "o seletor precisa oferecer os vivos — senão o teste acima mede nada").toContain(
    VIVO,
  );

  const open = page.getByTestId("arquivados-abrir");
  await expect(open).toBeVisible();
  await appearOfTruth(open, "botao da gaveta fechada");
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("arquivados-explicacao")).toHaveCount(0);
  await expect(page.getByTestId(`arquivado-${idOf(RETURNS)}`)).toHaveCount(0);
  await expect(open).toContainText(/Funis arquivados \(\s*[1-9]\d*\s*\)/);
  await capture(page, "01-gaveta-fechada");

  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  const rowArchived = page.getByTestId(`arquivado-${idOf(RETURNS)}`);
  await expect(rowArchived).toBeVisible();
  await appearOfTruth(rowArchived, "linha do funil arquivado");
  await expect(rowArchived).toContainText(RETURNS);
  await expect(page.getByTestId("arquivados-explicacao")).toBeVisible();
  await capture(page, "02-gaveta-aberta");

  await page.getByTestId(`desarquivar-${idOf(RETURNS)}`).click();
  await expect(page.getByTestId(`arquivado-${idOf(RETURNS)}`)).toHaveCount(0);
  const returned = page.getByTestId(`funil-${idOf(RETURNS)}`);
  await expect(returned).toBeVisible();
  await appearOfTruth(returned, "funil devolvido a lista viva");
  await capture(page, "03-devolvido");

  await page.reload();
  await expect(page.getByTestId(`funil-${idOf(RETURNS)}`)).toBeVisible();
  expect(
    await destinationsOffered(page),
    "funil tirado do arquivo tem de voltar a ser destino de importação",
  ).toContain(RETURNS);
});

test("filing on the screen falls into the drawer at the same time, and from there the funnel is excluded once and for all", async ({
  page,
}) => {
  await login(page, creds.users.manager!.email, creds.password);
  await irToPipelines(page);

  const target = idOf(DESCARTAVEL);
  await expect(rowLive(page, DESCARTAVEL)).toBeVisible();

  await page.getByTestId(`arquivar-${target}`).click();
  await expect(page.getByTestId(`arquivar-painel-${target}`)).toBeVisible();
  await page.getByTestId(`arquivar-confirmar-${target}`).click();
  await expect(rowLive(page, DESCARTAVEL)).toHaveCount(0);

  const open = page.getByTestId("arquivados-abrir");
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  const rowArchived = page.getByTestId(`arquivado-${target}`);
  await expect(rowArchived).toBeVisible();
  await appearOfTruth(rowArchived, "recem-arquivado na gaveta");
  await capture(page, "04-recem-arquivado-na-gaveta");

  await page.getByTestId(`excluir-arquivado-${target}`).click();
  const panel = page.getByTestId(`excluir-painel-${target}`);
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/não tem volta/i);
  await capture(page, "05-confirmar-exclusao");

  await page.getByTestId(`excluir-confirmar-${target}`).click();
  await expect(page.getByTestId(`arquivado-${target}`)).toHaveCount(0);
  await expect(rowLive(page, DESCARTAVEL)).toHaveCount(0);

  const { data: date } = await admin.from("crm_pipelines").select("id").eq("id", target).maybeSingle();
  expect(date, "o funil continua no banco — a tela mentiu sobre a exclusão").toBeNull();
});

test("Those who don't manage it don't see the drawer or the name of the archived funnel", async ({ page }) => {
  await login(page, creds.users.agent!.email, creds.password);
  await irToPipelines(page);

  await expect(rowLive(page, VIVO)).toBeVisible();

  await expect(page.getByTestId("arquivados")).toHaveCount(0);
  await expect(page.getByTestId("arquivados-abrir")).toHaveCount(0);
  await expect(page.getByTestId(`arquivado-${idOf(INVISIBLE)}`)).toHaveCount(0);
  await expect(page.getByText(INVISIBLE, { exact: true })).toHaveCount(0);
  await capture(page, "06-agent-sem-gaveta");
});
