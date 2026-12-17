import * as fs from "node:fs";
import * as path from "node:path";

import { test } from "./helpers/test";

import { admin, capture, creds, expect, recordQaEvidence, type Creds } from "./qa-l12-common";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const LABEL = "Ver se o horário está livre e já marcar";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");


async function loginWithTotp(
  page: import("@playwright/test").Page,
  email: string,
  password: string,
): Promise<void> {
  const secret = (
    JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as {
      admin_totp?: { secret: string };
    }
  ).admin_totp?.secret;
  if (!secret) throw new Error("sem admin_totp em .e2e-creds.json");

  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click({ timeout: 15_000 });
  await page.waitForURL(/\/login\/mfa/, { timeout: 90_000 });

  const digit1 = page.locator('input[aria-label="Dígito 1"]');
  const refusal = page.locator("form").getByRole("alert");
  for (let i = 0; i < 3; i++) {
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await digit1.click({ timeout: 15_000 });
    await page.keyboard.type(generateTotp(secret), { delay: 40 });
    const outcome = await Promise.race([
      page.waitForURL(/\/app\//, { timeout: 60_000 }).then(() => "entrou" as const, () => "nada" as const),
      refusal.waitFor({ state: "visible", timeout: 60_000 }).then(() => "recusado" as const, () => "nada" as const),
    ]);
    if (outcome === "entrou") return;
    recordQaEvidence(`[ambiente] MFA de ${email}: tentativa ${i + 1} = ${outcome}`);
    await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  }
  throw new Error(`MFA falhou para ${email} (url=${page.url()})`);
}

test.describe("Lot 12 — #942 the capacity on the agent's screen", () => {
  test.describe.configure({ timeout: 420_000 });
  let c: Creds;
  let agentId = "";

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();
    for (let i = 1; i <= 6 && !agentId; i++) {
      const { data: date, error } = await admin
        .from("ai_agents")
        .select("id, name, is_active, published_version_id")
        .eq("organization_id", c.org_id)
        .limit(1)
        .maybeSingle();
      if (error) {
        recordQaEvidence(`[ambiente] leitura de ai_agents: tentativa ${i} caiu (${error.message})`);
        await new Promise((r) => setTimeout(r, 4000));
        continue;
      }
      agentId = (date as { id: string } | null)?.id ?? "";
      recordQaEvidence(`#942 · agente da org = ${JSON.stringify(date)}`);
    }
  });

  test("the ability appears with a person's name, and the state in which it is born is registered", async ({
    page,
  }) => {
    expect(agentId, "a organização de teste tem um agente padrão").toBeTruthy();
    await loginWithTotp(page, c.users.admin!.email, c.password);
    await page.goto(`/app/ai/agents/${agentId}`);
    await page.waitForLoadState("networkidle").catch(() => {});

    const section = page.getByText("What the agent can do");
    await expect(section).toBeVisible({ timeout: 60_000 });



    const pkg = page.locator('[data-testid="pacote-vender"]');
    recordQaEvidence(`#942 · o pacote "Vender e mover o funil" está na tela = ${await pkg.count()}`);
    if (await pkg.count()) {
      recordQaEvidence(`#942 · texto do pacote = ${JSON.stringify((await pkg.innerText()).replace(/\n/g, " | "))}`);
    }
    await capture(page, "942-00-pacotes-do-agente");

    const advanced = page.locator('[data-testid="toggle-avancado"]');
    await expect(advanced).toBeVisible({ timeout: 30_000 });
    recordQaEvidence(`#942 · rótulo do avançado = "${await advanced.innerText()}"`);
    await advanced.click();

    const box = page.getByRole("checkbox", { name: LABEL });
    const quantas = await box.count();
    recordQaEvidence(`#942 · a caixa "${LABEL}" existe na tela = ${quantas}`);
    expect(quantas, "a capacidade nova tem de estar na tela de capacidades").toBeGreaterThan(0);



    const marked = await box.first().isChecked();
    recordQaEvidence(`#942 · a capacidade está ligada nesta instalação = ${marked}`);
    const consumption = await page.locator('[data-testid="consumo-teto"]').innerText().catch(() => "?");
    recordQaEvidence(`#942 · consumo do teto do agente semeado = "${consumption}"`);
    await capture(page, "942-01-capacidade-na-tela-do-agente");

    const description = await page
      .getByText(/Confere o horário que o cliente pediu/)
      .count();
    recordQaEvidence(`#942 · a tela explica o que a capacidade faz = ${description}`);


    const item = page.locator('[data-testid="capacidade-crm_find_and_book_appointment"]');
    recordQaEvidence(
      `#942 · data-marcada=${await item.getAttribute("data-marcada")} data-risco=${await item.getAttribute("data-risco")} · caixa desabilitada = ${await box.first().isDisabled()}`,
    );

    if (!marked) {


      try {
        await box.first().click({ timeout: 15_000 });
        recordQaEvidence(`#942 · depois do clique, a capacidade está ligada = ${await box.first().isChecked()}`);
      } catch (err) {
        recordQaEvidence(`#942 · o clique na capacidade NÃO completou: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
      }
      await capture(page, "942-02-capacidade-ligada");
    }

    recordQaEvidence(
      "#942 · NÃO MEDIDO: o agente conferir e reservar numa conversa de verdade. " +
        "Falta chave de IA (AI_GATEWAY_API_KEY/ANTHROPIC_API_KEY/OPENROUTER_API_KEY) — " +
        "sem ela o motor pula toda resposta com reason='ai_gateway_key_missing', que é o " +
        "estado declarado desta instalação.",
    );
  });
});
