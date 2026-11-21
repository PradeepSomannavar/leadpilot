import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

import { escolherDiaDesenhado, irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const RAIZ = path.resolve(__dirname, "../..");

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string };
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

/** Compromissos desenhados na grade — o `aria-label` traz "HH:mm às HH:mm". */
function cartoesDaGrade(page: import("@playwright/test").Page) {
  return page.getByTestId("grade-da-agenda").getByRole("button", { name: /\d{2}:\d{2} às \d{2}:\d{2}/ });
}

test("marcar um horário pela tela e vê-lo aparecer na grade — sem recarregar", async ({ page }) => {
  const creds = lerCreds();
  if (!creds.agenda) throw new Error(".e2e-creds.json sem o bloco `agenda` — rode `scripts/seed-e2e-agenda.ts`");

  // `manager`, e NÃO o primeiro da lista: o `admin` do seed tem MFA com challenge,
  // e esta spec não é sobre login. Mesmo motivo do molde `agente-marca-consulta`.
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");

  const respostas: string[] = [];
  page.on("response", (r) => {
    const eAgenda =
      r.url().includes("/api/v1/agenda/horarios-livres") ||
      r.url().includes("/api/v1/agenda/agendamentos");
    if (!eAgenda) return;
    void r
      .text()
      .then((t) => respostas.push(`${r.status()} ${r.request().method()} ${r.url().split("/api/v1/agenda/")[1]?.split("?")[0]} ${t.slice(0, 300)}`))
      .catch(() => respostas.push(`${r.status()} <corpo ilegível>`));
  });

  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });

  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });

  const diasDaSemana = await irParaASemanaSeguinte(page);

  const antes = await cartoesDaGrade(page).count();

  // ── marcar, pela tela, como um humano faria ────────────────────────────
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 10_000 });

  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: new RegExp(`^${creds.agenda.tipo_nome}`) }).click();

  try {
    await escolherDiaDesenhado(page, diasDaSemana);
  } catch (erro) {
    throw new Error(
      `nenhum dia com vaga no painel. O que a rota de horários respondeu:\n` +
        (respostas.length ? respostas.join("\n") : "  (a rota NÃO foi chamada)") +
        `\n\n${(erro as Error).message}`,
    );
  }

  const horario = page.locator('[data-testid^="horario-"]').first();
  await expect(horario, "o dia foi escolhido e não veio horário nenhum").toBeVisible({ timeout: 15_000 });
  const rotulo = (await horario.getAttribute("data-testid"))!.replace("horario-", "");
  await horario.click();

  await expect(page.getByTestId("confirmacao")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 15_000 });

  try {
    await expect
      // ⚠️ `includes("agendamentos")` sozinho casava também o GET que o
      // `useAgendamentos` dispara — a asserção passava pelo verbo errado e eu
      // quase concluí que o POST tinha funcionado. O método entra no filtro.
      .poll(() => respostas.filter((r) => /^2\d\d POST agendamentos/.test(r)).length, {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  } catch (erro) {
    throw new Error(
      "a tela disse que marcou e o POST não respondeu 2xx. Respostas da agenda:\n" +
        (respostas.length ? respostas.join("\n") : "  (nenhuma)") +
        `\n\n${(erro as Error).message}`,
    );
  }

  const criado = respostas.find((r) => r.startsWith("201 POST agendamentos"));
  const idCriado = criado?.match(/"id":"([0-9a-f-]{36})"/)?.[1];
  expect(idCriado, `o POST não devolveu id. Respostas:\n${respostas.join("\n")}`).toBeTruthy();

  await expect(
    page.getByTestId(`faixa-${idCriado}`),
    "o compromisso nasceu no banco e a grade não o desenhou sem F5 — " +
      "`useMarcarAgendamento` invalida `[\"agenda\"]` e `useAgendamentos` deveria refazer a busca",
  ).toBeAttached({ timeout: 20_000 });

  await expect(
    page.getByTestId("faixa-00000000-0000-4000-8000-000000000000"),
    "a sonda de identidade casa um id inexistente — ela não distingue nada",
  ).toHaveCount(0);

  const cartaoCriado = page.locator(`button:has([data-testid="faixa-${idCriado}"])`);
  await expect(
    cartaoCriado,
    `o horário ${rotulo} foi marcado e o cartão dele não anuncia esse horário`,
  ).toHaveAttribute("aria-label", new RegExp(`${rotulo} às`), { timeout: 10_000 });

  const apagou = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id: idCriado, reason: "limpeza da spec de marcar pela tela" },
  });
  expect(
    apagou.ok(),
    `a spec não conseguiu cancelar o que criou (${apagou.status()}): a agenda vai encher a cada corrida`,
  ).toBe(true);
});
