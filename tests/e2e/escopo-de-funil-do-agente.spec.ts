import { execFileSync } from "node:child_process";

import { esperarARevelacaoNasCargas, test, expect, type Browser, type Page } from "./helpers/test";

import { loginComoAdmin, lerCreds, type CredsE2E } from "./helpers/login-admin";

let creds: CredsE2E = lerCreds();

test.use({ locale: "pt-BR" });

// Mesmo orçamento dos vizinhos: o login pode disparar uma re-semeadura de
// credenciais quando outra sessão rotaciona o fator TOTP deste banco.
test.describe.configure({ timeout: 240_000 });

test.describe.configure({ mode: "serial" });

let pagina: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000);
  const contexto = await browser.newContext({ locale: "pt-BR" });
  contexto.on("page", esperarARevelacaoNasCargas);
  pagina = await contexto.newPage();

  creds = await loginComoAdmin(pagina, creds);

  execFileSync("npx", ["tsx", "scripts/seed-e2e-capacidades.ts"], { stdio: "inherit" });
  creds = lerCreds();
});

test.afterAll(async () => {
  await pagina?.context().close();
});

function agenteDeTeste(): string {
  const id = creds.capacidades?.agent_id;
  if (id === undefined || id === "") {
    throw new Error(
      "`.e2e-creds.json` sem `capacidades.agent_id` — o beforeAll deveria ter semeado. " +
        "Rode `pnpm exec tsx scripts/seed-e2e-capacidades.ts` com o ambiente do e2e.",
    );
  }
  return id;
}

/** Abre a aba do Operador, onde a marcação de funis vive. */
async function abrirOperacao(): Promise<void> {
  await pagina.goto(`/app/ai/agents/${agenteDeTeste()}`);
  await pagina.getByTestId("papel-operacao").click();
  await expect(pagina.getByText(/em que neg(ó|o)cios ele pode mexer/i)).toBeVisible({
    timeout: 20_000,
  });
}

test.describe("a marcação de funis do assistente", () => {
  test("nasce FECHADA e a tela explica o que isso significa", async () => {
    await abrirOperacao();

    // Falha fechada: o agente do seed nunca marcou funil nenhum.
    const semFunil = pagina.getByTestId("agente-sem-funil");
    await expect(semFunil).toBeVisible();
    await expect(semFunil).toContainText(/não mexe em negócio/i);

    // Controle de que o caso mede o estado vazio, e não uma tela que não
    // carregou: os funis da organização estão listados ao lado do aviso.
    await expect(
      pagina.getByTestId("agente-funis").locator('input[type="checkbox"]').first(),
    ).toBeVisible();

    await pagina.screenshot({
      path: "evidence/spec-17/escopo-nasce-fechado.png",
      fullPage: true,
    });
  });

  test("marcar um funil SOBREVIVE ao salvar e recarregar", async () => {
    await abrirOperacao();

    const caixas = pagina.getByTestId("agente-funis").locator('input[type="checkbox"]');
    const quantos = await caixas.count();
    expect(quantos, "a organização de teste precisa ter funil para marcar").toBeGreaterThan(0);

    // Controle: antes de marcar, nenhuma está marcada. E a caixa está
    // habilitada — logado como admin, que é a única role que edita agente.
    await expect(caixas.first()).not.toBeChecked();
    await expect(caixas.first()).toBeEnabled();

    await caixas.first().check();
    // O aviso de "nenhum funil" some assim que algo é marcado.
    await expect(pagina.getByTestId("agente-sem-funil")).toHaveCount(0);

    await pagina.getByRole("button", { name: /salvar rascunho/i }).first().click();

    await expect(pagina.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 30_000 });
    await abrirOperacao();

    const depois = pagina.getByTestId("agente-funis").locator('input[type="checkbox"]');
    await expect(depois.first(), "a marcação não sobreviveu ao reload").toBeChecked({
      timeout: 20_000,
    });

    await pagina.screenshot({
      path: "evidence/spec-17/escopo-sobrevive-ao-reload.png",
      fullPage: true,
    });
  });
});
