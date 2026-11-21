import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { escolherUltimoDiaCheio } from "./helpers/agenda-semana-integra";

const RAIZ = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 180_000 });

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string };
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  const c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.agenda) throw new Error(".e2e-creds.json sem o bloco `agenda` — rode `scripts/seed-e2e-agenda.ts`");
  return c;
}

async function entrar(page: Page, creds: Creds) {
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test("marcar, clicar em 'Ver na agenda', e ENCONTRAR o compromisso na grade", async ({ page }) => {
  const creds = lerCreds();
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, creds);

  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Novo agendamento/i }).click();
  // O tipo do seed, e não o primeiro da lista: só ele tem jornada publicada.
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^${creds.agenda!.tipo_nome}`) }).click();

  await escolherUltimoDiaCheio(page);

  const horario = page.locator('[data-testid^="horario-"]').first();
  await expect(horario, "o dia foi escolhido e não veio horário nenhum").toBeVisible({ timeout: 15_000 });
  await horario.click();

  await expect(page.getByTestId("confirmacao")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("confirmar-marcacao").click();

  const verNaAgenda = page.getByTestId("ver-na-agenda");
  await expect(verNaAgenda, "marquei e a confirmação não apareceu").toBeVisible({ timeout: 20_000 });

  // ── O CLIQUE QUE NINGUÉM DAVA ────────────────────────────────────────────
  await verNaAgenda.click();

  // 1. o painel sai da frente
  await expect(
    page.getByTestId("painel-de-marcacao"),
    "cliquei em 'Ver na agenda' e o painel continuou aberto por cima da grade",
  ).toBeHidden({ timeout: 15_000 });

  await expect(
    page.getByText(creds.agenda!.tipo_nome, { exact: false }).first(),
    "a grade não mostra o compromisso recém-marcado — o botão fechou o painel e " +
      "deixou a grade na semana corrente, que é o mesmo 'nada acontece' com um passo a mais",
  ).toBeVisible({ timeout: 20_000 });

  await page.screenshot({ path: "evidence/calendario/d2-ver-na-agenda.png", fullPage: false });
});
