import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

const ROOT = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 150_000 });

const NOTICE_PT =
  "There is a new version of this skill in the catalog. If you edited this copy, your changes stay only in the Version history: once you adopt it, the new catalog version becomes the active one. Review before adopting.";
const NOTICE_ES =
  "Hay una versión nueva de esta skill en el catálogo. Si editaste esta copia, tus cambios quedan solo en el Historial de versiones: al adoptarla, la versión nueva del catálogo pasa a ser la activa. Revisa antes de adoptar.";
const TITULO_PT = "If you adopt the catalog version, this changes:";
const TITULO_ES = "Si adoptas la versión del catálogo, cambia:";

const DESCRIPTION_OLD = "Atende o cliente pelo WhatsApp e fecha o agendamento.";
const DESCRIPTION_NEW =
  "Atende o cliente pelo WhatsApp, fecha o agendamento e cuida da lista de espera.";

interface SkillVersionNew {
  nome: string;
  versao_copia: string;
  versao_plataforma: string;
  descricao_copia: string;
  descricao_plataforma: string;
  com_versao_nova: boolean;
}

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  skill_versao_nova?: SkillVersionNew;
}

function seed(): Creds {
  const p = path.join(ROOT, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  execFileSync(path.join(ROOT, "node_modules", ".bin", "tsx"), ["scripts/seed-e2e-skill-new-version.ts"], {
    stdio: "inherit",
    cwd: ROOT,
    env: process.env,
  });
  const c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.skill_versao_nova) throw new Error("o seed rodou e não gravou o bloco `skill_versao_nova`");
  return c;
}

async function signIn(page: import("@playwright/test").Page, creds: Creds) {
  const user = creds.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

function card(page: import("@playwright/test").Page, name: string) {
  return page.locator("li").filter({ hasText: name });
}

async function switchToSpanish(page: import("@playwright/test").Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.getByTestId("seletor-de-idioma").click();
  const reload = page.waitForEvent("load");
  await page.getByTestId("idioma-es").click();
  await reload;
  await expect(page.getByTestId("seletor-de-idioma")).toHaveText("ES");
}

test.afterAll(() => {
  seed();
});

test("the Skills panel notifies you of the new version of the catalog in pt-BR and es, and the warning disappears when adopting", async ({
  page,
}) => {
  const creds = seed();
  const skill = creds.skill_versao_nova as SkillVersionNew;
  if (skill.com_versao_nova) {
    expect(skill.descricao_copia, "o seed não instalou a cópia antiga").toBe(DESCRIPTION_OLD);
    expect(skill.descricao_plataforma, "o seed não publicou a versão nova").toBe(DESCRIPTION_NEW);
  }
  await signIn(page, creds);

  await page.goto("/app/ai/skills");
  const cardOfSkill = card(page, skill.nome);
  await expect(cardOfSkill, `a skill semeada não aparece instalada em /app/ai/skills`).toBeVisible({
    timeout: 20_000,
  });
  await expect(cardOfSkill.getByText(skill.descricao_copia, { exact: true })).toBeVisible();

  await expect(cardOfSkill.getByText(NOTICE_PT, { exact: true })).toBeVisible();
  await expect(cardOfSkill.getByText(TITULO_PT, { exact: true })).toBeVisible();
  await expect(cardOfSkill.getByText("Activation keywords")).toBeVisible();
  await expect(cardOfSkill.getByText("+reatendimento, lista de espera")).toBeVisible();
  await expect(cardOfSkill.getByText("−legado")).toBeVisible();
  await expect(cardOfSkill.getByText(/Procedimento \(corpo\):\s*\+2\s*−\s*1/)).toBeVisible();
  await expect(cardOfSkill.getByText("• Descrição")).toBeVisible();

  await switchToSpanish(page);

  await expect(cardOfSkill.getByText(NOTICE_ES, { exact: true })).toBeVisible();
  await expect(cardOfSkill.getByText(TITULO_ES, { exact: true })).toBeVisible();
  await expect(cardOfSkill.getByText("Palabras clave de activación")).toBeVisible();
  await expect(cardOfSkill.getByText("+reatendimento, lista de espera")).toBeVisible();
  await expect(cardOfSkill.getByText("−legado")).toBeVisible();
  await expect(cardOfSkill.getByText(/Procedimiento \(cuerpo\):\s*\+2\s*−\s*1/)).toBeVisible();
  await expect(cardOfSkill.getByText("• Descripción")).toBeVisible();

  await cardOfSkill.getByRole("button", { name: "Adoptar versión nueva" }).click();
  await expect(cardOfSkill.getByText(NOTICE_ES, { exact: true })).toHaveCount(0, { timeout: 20_000 });

  await page.reload();
  await expect(page.getByTestId("seletor-de-idioma")).toHaveText("ES");
  const afterOfAdopt = card(page, skill.nome);
  await expect(afterOfAdopt, "adotar desinstalou a skill").toBeVisible({ timeout: 20_000 });
  await expect(afterOfAdopt.getByText(NOTICE_ES, { exact: true })).toHaveCount(0);
  await expect(afterOfAdopt.getByText(TITULO_ES, { exact: true })).toHaveCount(0);
  await expect(afterOfAdopt.getByText(skill.descricao_plataforma, { exact: true })).toBeVisible();
});
