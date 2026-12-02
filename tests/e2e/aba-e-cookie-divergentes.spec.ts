import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { test, expect } from "./helpers/test";
import type { Page } from "./helpers/test";

const ROOT = path.resolve(__dirname, "../..");


test.describe.configure({ timeout: 180_000 });

interface TwoOrgs {
  org_a_id: string;
  org_b_id: string;
  org_b_nome: string;
  tipo_a: { slug: string; nome: string; id: string };
  tipo_b: { slug: string; nome: string; id: string };
}

interface Creds {
  org_name?: string;
  password: string;
  users: Record<string, { email: string } | undefined>;
  duas_orgs?: TwoOrgs;
}


function readCreds(): Creds {
  const p = path.join(ROOT, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.duas_orgs) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-duas-organizacoes.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  if (!c.duas_orgs) throw new Error("o seed rodou e não gravou o bloco `duas_orgs`");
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

async function switchTo(page: Page, orgId: string, name: string) {
  await page.getByTestId("tenant-switcher").click();
  await page.getByTestId(`tenant-switcher-item-${orgId}`).click();
  if (!name) return;
  const selector = page.getByTestId("tenant-switcher");
  await expect(selector, `a troca para "${name}" não terminou`).toBeEnabled({ timeout: 60_000 });
  await expect(selector, `a troca para "${name}" não pegou`).toContainText(name, { timeout: 20_000 });
}

function noticeDivergent(page: Page, orgOfSession: string) {
  return page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "→" })
    .filter({ hasText: orgOfSession });
}

async function markLife(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __abaQueFicouParaTras?: { marca: string; url: string } }).__abaQueFicouParaTras =
      { marca: "viva", url: window.location.href };
  });
}

async function lifeOfTab(page: Page): Promise<{ marca: string | undefined; url: string | undefined }> {
  return page.evaluate(() => {
    const w = window as unknown as { __abaQueFicouParaTras?: { marca: string; url: string } };
    return { marca: w.__abaQueFicouParaTras?.marca, url: w.__abaQueFicouParaTras?.url };
  });
}

test("two tabs in the same cookie: the one in A receives the warning in focus and its writing is refused", async ({
  page,
  context,
}) => {
  const creds = readCreds();
  const d = creds.duas_orgs as TwoOrgs;


  await signIn(page, creds);
  await switchTo(page, d.org_a_id, creds.org_name ?? "");
  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });


  const name = `Recusado E2E ${Date.now().toString().slice(-6)}`;
  await page.getByTestId("abrir-novo-tipo").click();
  await expect(page.getByTestId("form-novo-tipo")).toBeVisible();
  await page.getByTestId("novo-tipo-nome").fill(name);
  await page.getByTestId("novo-tipo-categoria").selectOption("retorno");
  await page.getByTestId("novo-tipo-duracao").fill("15");

  await markLife(page);
  const urlBefore = page.url();


  const tabThatSwitch = await context.newPage();
  await tabThatSwitch.goto("/app");
  await switchTo(tabThatSwitch, d.org_b_id, d.org_b_nome);



  await page.bringToFront();
  await expect(
    noticeDivergent(page, d.org_b_nome),
    "o aviso apareceu SEM o foco — a metade 1 é sobre o aviso no foco, não sobre um aviso que chega sozinho",
  ).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  const notice = noticeDivergent(page, d.org_b_nome);
  await expect(
    notice,
    "a aba que ficou em A não recebeu o aviso de organização divergente depois do foco",
  ).toBeVisible({ timeout: 20_000 });


  await expect(notice, "o aviso não nomeou a organização da sessão").toContainText(d.org_b_nome);
  await expect(
    notice,
    `o aviso não nomeou a organização DA ABA — ele é "${creds.org_name} → ${d.org_b_nome}"`,
  ).toContainText(creds.org_name ?? "");
  const buttonOfNotice = notice.locator("[data-action]");
  await expect(buttonOfNotice, "o aviso não ofereceu a decisão de recarregar").toHaveCount(1);
  expect(
    (await buttonOfNotice.innerText()).trim(),
    "o botão do aviso veio sem rótulo — quem lê a tela não tem como saber o que ele faz",
  ).not.toBe("");


  const life = await lifeOfTab(page);
  expect(
    life.marca,
    "a aba foi trocada de documento sem ninguém pedir — a marca de vida sumiu",
  ).toBe("viva");
  expect(page.url(), "a URL da aba mudou sozinha").toBe(urlBefore);
  await expect(
    page.getByTestId("tenant-switcher"),
    "a aba recarregou e já mostra a organização da sessão — o aviso teria sido trocado por uma recarga",
  ).not.toContainText(d.org_b_nome);

  const refusal = page.waitForResponse(
    (r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "POST",
  );
  await page.getByTestId("salvar-novo-tipo").click();
  const response = await refusal;
  expect(response.status(), "a escrita da aba divergente não foi recusada com 409").toBe(409);
  const body = (await response.json()) as { error?: { code?: string } };
  expect(
    body.error?.code,
    "a recusa não veio com o código próprio `org_divergente` — a tela não tem como traduzi-la no mesmo aviso",
  ).toBe("org_divergente");

  await expect(
    page.getByTestId("form-novo-tipo"),
    "a tela se comportou como quem salvou — o formulário fechou",
  ).toBeVisible();

  const credentials = credenciaisSupabaseDeTeste();
  const admin = createClient(credentials.url, credentials.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: recorded, error } = await admin
    .from("calendar_event_types")
    .select("id, organization_id")
    .eq("name", name);
  if (error) throw new Error(`conferir o banco falhou: ${error.message}`);
  expect(
    recorded,
    `a escrita que o servidor recusou gravou assim mesmo: ${JSON.stringify(recorded)}`,
  ).toEqual([]);

  const nameControl = `Controle E2E ${Date.now().toString().slice(-6)}`;
  const control = await page.evaluate(async (body) => {
    const r = await fetch("/api/v1/agenda/tipos", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    return { status: r.status };
  }, { name: nameControl, category: "retorno", duration_minutes: 15, location_kind: "in_person" });
  expect(
    control.status,
    "sem o header da aba a MESMA escrita foi recusada — então o que esta spec mede não é a divergência",
  ).toBe(201);

  const { data: inControl, error: errorControl } = await admin
    .from("calendar_event_types")
    .select("id, organization_id")
    .eq("name", nameControl);
  if (errorControl) throw new Error(`conferir o banco falhou: ${errorControl.message}`);
  expect(
    inControl?.map((l) => l.organization_id),
    "a escrita sem o header não caiu na organização do cookie (a B)",
  ).toEqual([d.org_b_id]);

  const { error: errorCleanup } = await admin
    .from("calendar_event_types")
    .delete()
    .eq("id", inControl![0]!.id);
  if (errorCleanup) throw new Error(`limpar o controle falhou: ${errorCleanup.message}`);

  await page.screenshot({ path: "evidence/auth/2335-aba-e-cookie-divergentes.png", fullPage: true });
});
