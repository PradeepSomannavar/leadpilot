import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

import { escolherDiaDesenhado, irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const root = path.resolve(__dirname, "../..");

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

function cardsOfGrade(page: import("@playwright/test").Page) {
  return page.getByTestId("grade-da-agenda").getByRole("button", { name: /\d{2}:\d{2} às \d{2}:\d{2}/ });
}

test("set a time on the screen and see it appear in the grid — without reloading", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  if (!credentialsLocal1.agenda) throw new Error(".e2e-creds.json sem o bloco `agenda` — rode `scripts/seed-e2e-agenda.ts`");

  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");

  const responses: string[] = [];
  page.on("response", (r) => {
    const ecalendar =
      r.url().includes("/api/v1/agenda/horarios-livres") ||
      r.url().includes("/api/v1/agenda/agendamentos");
    if (!ecalendar) return;
    void r
      .text()
      .then((t) => responses.push(`${r.status()} ${r.request().method()} ${r.url().split("/api/v1/agenda/")[1]?.split("?")[0]} ${t.slice(0, 300)}`))
      .catch(() => responses.push(`${r.status()} <corpo ilegível>`));
  });

  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });

  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });

  const daysDaweek = await irParaASemanaSeguinte(page);

  const before = await cardsOfGrade(page).count();

  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 10_000 });

  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: new RegExp(`^${credentialsLocal1.agenda.tipo_nome}`) }).click();

  try {
    await escolherDiaDesenhado(page, daysDaweek);
  } catch (errorr) {
    throw new Error(
      `nenhum dia com vaga no painel. O que a rota de horários respondeu:\n` +
        (responses.length ? responses.join("\n") : "  (a rota NÃO foi chamada)") +
        `\n\n${(errorr as Error).message}`,
    );
  }

  const schedule = page.locator('[data-testid^="horario-"]').first();
  await expect(schedule, "o dia foi escolhido e não veio horário nenhum").toBeVisible({ timeout: 15_000 });
  const label = (await schedule.getAttribute("data-testid"))!.replace("horario-", "");
  await schedule.click();

  await expect(page.getByTestId("confirmacao")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 15_000 });

  try {
    await expect



      .poll(() => responses.filter((r) => /^2\d\d POST agendamentos/.test(r)).length, {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  } catch (errorr) {
    throw new Error(
      "a tela disse que marcou e o POST não respondeu 2xx. Respostas da agenda:\n" +
        (responses.length ? responses.join("\n") : "  (nenhuma)") +
        `\n\n${(errorr as Error).message}`,
    );
  }

  const created = responses.find((r) => r.startsWith("201 POST agendamentos"));
  const idcreated = created?.match(/"id":"([0-9a-f-]{36})"/)?.[1];
  expect(idcreated, `o POST não devolveu id. Respostas:\n${responses.join("\n")}`).toBeTruthy();

  await expect(
    page.getByTestId(`faixa-${idcreated}`),
    "o compromisso nasceu no banco e a grade não o desenhou sem F5 — " +
      "`useMarcarAgendamento` invalida `[\"agenda\"]` e `useAgendamentos` deveria refazer a busca",
  ).toBeAttached({ timeout: 20_000 });

  await expect(
    page.getByTestId("faixa-00000000-0000-4000-8000-000000000000"),
    "a sonda de identidade casa um id inexistente — ela não distingue nada",
  ).toHaveCount(0);

  const cardcreated = page.locator(`button:has([data-testid="faixa-${idcreated}"])`);
  await expect(
    cardcreated,
    `o horário ${label} foi marcado e o cartão dele não anuncia esse horário`,
  ).toHaveAttribute("aria-label", new RegExp(`${label} às`), { timeout: 10_000 });

  const erased = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id: idcreated, reason: "limpeza da spec de marcar pela tela" },
  });
  expect(
    erased.ok(),
    `a spec não conseguiu cancelar o que criou (${erased.status()}): a agenda vai encher a cada corrida`,
  ).toBe(true);
});
