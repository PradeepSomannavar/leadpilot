import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { test, expect } from "./helpers/test";
import type { Page } from "./helpers/test";

const RAIZ = path.resolve(__dirname, "../..");

// Login + duas abas + troca de organização + as duas metades.
test.describe.configure({ timeout: 180_000 });

interface DuasOrgs {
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
  duas_orgs?: DuasOrgs;
}

/** O mesmo da spec irmã `agenda-escopo-da-organizacao.spec.ts`: mesmo seed, mesmo usuário. */
function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.duas_orgs) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-duas-organizacoes.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  if (!c.duas_orgs) throw new Error("o seed rodou e não gravou o bloco `duas_orgs`");
  return c;
}

async function entrar(page: Page, creds: Creds) {
  // `manager` pelo mesmo motivo das specs irmãs: o `admin` do seed tem TOTP, e
  // a tela de 2FA não é o assunto aqui.
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function trocarPara(page: Page, orgId: string, nome: string) {
  await page.getByTestId("tenant-switcher").click();
  await page.getByTestId(`tenant-switcher-item-${orgId}`).click();
  if (!nome) return;
  const seletor = page.getByTestId("tenant-switcher");
  await expect(seletor, `a troca para "${nome}" não terminou`).toBeEnabled({ timeout: 60_000 });
  await expect(seletor, `a troca para "${nome}" não pegou`).toContainText(nome, { timeout: 20_000 });
}

function avisoDivergente(page: Page, orgDaSessao: string) {
  return page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "→" })
    .filter({ hasText: orgDaSessao });
}

async function marcarAVida(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __abaQueFicouParaTras?: { marca: string; url: string } }).__abaQueFicouParaTras =
      { marca: "viva", url: window.location.href };
  });
}

async function vidaDaAba(page: Page): Promise<{ marca: string | undefined; url: string | undefined }> {
  return page.evaluate(() => {
    const w = window as unknown as { __abaQueFicouParaTras?: { marca: string; url: string } };
    return { marca: w.__abaQueFicouParaTras?.marca, url: w.__abaQueFicouParaTras?.url };
  });
}

test("duas abas no mesmo cookie: a que ficou em A recebe o aviso no foco e a escrita dela é recusada", async ({
  page,
  context,
}) => {
  const creds = lerCreds();
  const d = creds.duas_orgs as DuasOrgs;

  // ── ABA 1 — a que vai ficar PARA TRÁS ─────────────────────────────────────
  await entrar(page, creds);
  await trocarPara(page, d.org_a_id, creds.org_name ?? "");
  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });

  // Nome único por execução: uma spec que só passa na primeira é pior que nenhuma.
  const nome = `Recusado E2E ${Date.now().toString().slice(-6)}`;
  await page.getByTestId("abrir-novo-tipo").click();
  await expect(page.getByTestId("form-novo-tipo")).toBeVisible();
  await page.getByTestId("novo-tipo-nome").fill(nome);
  await page.getByTestId("novo-tipo-categoria").selectOption("retorno");
  await page.getByTestId("novo-tipo-duracao").fill("15");

  await marcarAVida(page);
  const urlAntes = page.url();

  // ── ABA 2 — MESMO context (mesmo cookie), e é ELA que troca ───────────────
  const abaQueTroca = await context.newPage();
  await abaQueTroca.goto("/app");
  await trocarPara(abaQueTroca, d.org_b_id, d.org_b_nome);
  // A troca é `window.location.assign` na aba 2: recarrega SÓ ela. A aba 1
  // segue com as props de A enquanto o cookie da SESSÃO já é B.

  await page.bringToFront();
  await expect(
    avisoDivergente(page, d.org_b_nome),
    "o aviso apareceu SEM o foco — a metade 1 é sobre o aviso no foco, não sobre um aviso que chega sozinho",
  ).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  const aviso = avisoDivergente(page, d.org_b_nome);
  await expect(
    aviso,
    "a aba que ficou em A não recebeu o aviso de organização divergente depois do foco",
  ).toBeVisible({ timeout: 20_000 });
  // O aviso NOMEIA as duas organizações ("A → B"): é o servidor que diz pela
  // qual a sessão resolve agora, e ela é a B da outra aba.
  await expect(aviso, "o aviso não nomeou a organização da sessão").toContainText(d.org_b_nome);
  await expect(
    aviso,
    `o aviso não nomeou a organização DA ABA — ele é "${creds.org_name} → ${d.org_b_nome}"`,
  ).toContainText(creds.org_name ?? "");
  const botaoDoAviso = aviso.locator("[data-action]");
  await expect(botaoDoAviso, "o aviso não ofereceu a decisão de recarregar").toHaveCount(1);
  expect(
    (await botaoDoAviso.innerText()).trim(),
    "o botão do aviso veio sem rótulo — quem lê a tela não tem como saber o que ele faz",
  ).not.toBe("");

  // E NADA de recarga sozinha. Três provas independentes:
  const vida = await vidaDaAba(page);
  expect(
    vida.marca,
    "a aba foi trocada de documento sem ninguém pedir — a marca de vida sumiu",
  ).toBe("viva");
  expect(page.url(), "a URL da aba mudou sozinha").toBe(urlAntes);
  await expect(
    page.getByTestId("tenant-switcher"),
    "a aba recarregou e já mostra a organização da sessão — o aviso teria sido trocado por uma recarga",
  ).not.toContainText(d.org_b_nome);

  const recusa = page.waitForResponse(
    (r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "POST",
  );
  await page.getByTestId("salvar-novo-tipo").click();
  const resposta = await recusa;
  expect(resposta.status(), "a escrita da aba divergente não foi recusada com 409").toBe(409);
  const corpo = (await resposta.json()) as { error?: { code?: string } };
  expect(
    corpo.error?.code,
    "a recusa não veio com o código próprio `org_divergente` — a tela não tem como traduzi-la no mesmo aviso",
  ).toBe("org_divergente");

  await expect(
    page.getByTestId("form-novo-tipo"),
    "a tela se comportou como quem salvou — o formulário fechou",
  ).toBeVisible();

  const credenciais = credenciaisSupabaseDeTeste();
  const admin = createClient(credenciais.url, credenciais.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: gravados, error } = await admin
    .from("calendar_event_types")
    .select("id, organization_id")
    .eq("name", nome);
  if (error) throw new Error(`conferir o banco falhou: ${error.message}`);
  expect(
    gravados,
    `a escrita que o servidor recusou gravou assim mesmo: ${JSON.stringify(gravados)}`,
  ).toEqual([]);

  const nomeControle = `Controle E2E ${Date.now().toString().slice(-6)}`;
  const controle = await page.evaluate(async (corpo) => {
    const r = await fetch("/api/v1/agenda/tipos", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
      credentials: "same-origin",
    });
    return { status: r.status };
  }, { name: nomeControle, category: "retorno", duration_minutes: 15, location_kind: "in_person" });
  expect(
    controle.status,
    "sem o header da aba a MESMA escrita foi recusada — então o que esta spec mede não é a divergência",
  ).toBe(201);

  const { data: noControle, error: erroControle } = await admin
    .from("calendar_event_types")
    .select("id, organization_id")
    .eq("name", nomeControle);
  if (erroControle) throw new Error(`conferir o banco falhou: ${erroControle.message}`);
  expect(
    noControle?.map((l) => l.organization_id),
    "a escrita sem o header não caiu na organização do cookie (a B)",
  ).toEqual([d.org_b_id]);

  const { error: erroLimpeza } = await admin
    .from("calendar_event_types")
    .delete()
    .eq("id", noControle![0]!.id);
  if (erroLimpeza) throw new Error(`limpar o controle falhou: ${erroLimpeza.message}`);

  await page.screenshot({ path: "evidence/auth/2335-aba-e-cookie-divergentes.png", fullPage: true });
});
