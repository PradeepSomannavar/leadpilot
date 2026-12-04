import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { HREF_MINHAS_TAREFAS } from "../../lib/tarefas/tipos";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/minhas-tarefas-no-celular");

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
const PREFIX = "Tarefa celular E2E";
const MY = `${PREFIX} minha ${SUFFIX}`;
const ALHEIA = `${PREFIX} alheia ${SUFFIX}`;

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function cleanFixtures(): Promise<void> {
  await admin
    .from("crm_tasks")
    .delete()
    .eq("organization_id", creds.org_id)
    .like("title", `${PREFIX} %`);
}

function row(page: Page, titulo: string): Locator {
  return page
    .getByText(titulo, { exact: true })
    .locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' group ')][1]");
}

async function height(target: Locator): Promise<number> {
  return target.evaluate((el) => el.getBoundingClientRect().height);
}

test.describe("My tasks on my phone — what the reminder opens", () => {
  test.describe.configure({ timeout: 180_000 });
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await cleanFixtures();

    const deadline = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const { error } = await admin.from("crm_tasks").insert([
      {
        organization_id: creds.org_id,
        title: MY,
        status: "pending",
        due_date: deadline,
        assigned_to: creds.users.agent!.id,
        created_by: creds.users.manager!.id,
      },
      {
        organization_id: creds.org_id,
        title: ALHEIA,
        status: "pending",
        due_date: deadline,
        assigned_to: creds.users.manager!.id,
        created_by: creds.users.manager!.id,
      },
    ]);
    if (error) throw new Error(`tarefas: ${error.message}`);
  });

  test.afterAll(async () => {
    await cleanFixtures();
  });

  test("only mine via the reminder URL; 'All' brings the others; finger targets; play completes", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(HREF_MINHAS_TAREFAS);
    const screen = page.getByRole("main");

    await expect(screen.getByText(MY, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(screen.getByText(ALHEIA, { exact: true })).toHaveCount(0);
    await capture(page, "01-minhas-pela-url-do-lembrete");

    expect(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches && matchMedia("(hover: none)").matches),
      "o navegador precisa se apresentar como toque (pointer: coarse, hover: none)",
    ).toBe(true);

    const selector = screen.getByRole("combobox", { name: "Owner" });
    await expect(selector).toContainText("Mine");
    const hSelector = await height(selector);
    expect(hSelector, `"Responsável" com ${hSelector}px de altura — alvo de dedo é 44px`).toBeGreaterThanOrEqual(44);
    for (const name of ["Refresh", "New task"]) {
      const h = await height(screen.getByRole("button", { name: name, exact: true }));
      expect(h, `"${name}" com ${h}px de altura — alvo de dedo é 44px`).toBeGreaterThanOrEqual(44);
    }
    await expect(screen.getByRole("button", { name: "Calendar", exact: true })).toBeHidden();

    const my = row(page, MY);
    const box = my.getByRole("checkbox", { name: "Mark as complete" });
    const range = await box.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const points: Array<[number, number]> = [
        [cx - 20, cy],
        [cx + 20, cy],
        [cx, cy - 20],
        [cx, cy + 20],
      ];
      return {
        desenho: r.width,
        acertos: points.map(([x, y]) => document.elementFromPoint(x, y)?.closest("button") === el),
      };
    });
    expect(range.desenho, "o desenho da caixa continua pequeno").toBeLessThan(24);
    expect(range.acertos, "a 20px do centro, o toque ainda cai na caixa").toEqual([true, true, true, true]);

    const lapis = my.getByRole("button", { name: "Edit the task" });
    const measurementOfLapis = await lapis.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, opacidade: Number(getComputedStyle(el.parentElement!).opacity) };
    });
    expect(measurementOfLapis.w).toBeGreaterThanOrEqual(44);
    expect(measurementOfLapis.h).toBeGreaterThanOrEqual(44);
    expect(measurementOfLapis.opacidade, "sem hover, o lápis precisa estar à vista").toBeGreaterThan(0.9);

    const surplus = await page.evaluate(
      () => document.body.scrollWidth - document.documentElement.clientWidth,
    );
    expect(surplus, `a página rola ${surplus}px para o lado`).toBeLessThanOrEqual(1);
    const surplusInMain = await screen.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(surplusInMain, `o conteúdo rola ${surplusInMain}px para o lado dentro do <main>`).toBeLessThanOrEqual(1);

    await selector.tap();
    await page.getByRole("option", { name: "All", exact: true }).tap();
    await expect(screen.getByText(ALHEIA, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(screen.getByText(MY, { exact: true })).toBeVisible();
    await capture(page, "02-todos");

    await box.tap();
    await expect
      .poll(
        async () => {
          const { data: date } = await admin
            .from("crm_tasks")
            .select("status")
            .eq("organization_id", creds.org_id)
            .eq("title", MY)
            .single();
          return (date as { status: string } | null)?.status;
        },
        { timeout: 30_000 },
      )
      .toBe("done");
    await expect(screen.getByText(MY, { exact: true })).toHaveCount(0, { timeout: 30_000 });
    await capture(page, "03-concluida-pelo-toque");
  });
});
