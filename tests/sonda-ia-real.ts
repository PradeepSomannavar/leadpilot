import * as fs from "node:fs";
import { chromium, type Page } from "@playwright/test";

import { generateTotp, msUntilNextTotpWindow } from "./e2e/utils/totp";

const BASE = "http://localhost:3011";
const TEMPLATE = "GPT-5.6 Terra";
const KEY = process.env.OPENAI_API_KEY;
if (!KEY) throw new Error("defina OPENAI_API_KEY no ambiente (não em arquivo)");

const C = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8")) as {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp: { secret: string };
};
const DIR = "evidence/ai-360-w1";
let lastCode: string | null = null;

async function loginAdmin(p: Page): Promise<void> {
  await p.goto(`${BASE}/login`);
  await p.locator("#email").fill(C.users.admin!.email);
  await p.locator("#password").fill(C.password);
  await p.getByRole("button", { name: "Log in", exact: true }).click();
  await p.waitForURL(/\/login\/mfa/);
  for (let i = 0; i < 3; i++) {
    if (msUntilNextTotpWindow() < 3_000 || generateTotp(C.admin_totp.secret) === lastCode) {
      await p.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
    const code = generateTotp(C.admin_totp.secret);
    lastCode = code;
    const d = p.locator('input[aria-label="Dígito 1"]');
    await d.waitFor({ state: "visible", timeout: 15_000 });
    await d.click();
    await p.keyboard.type(code, { delay: 40 });
    try {
      await p.waitForURL(/\/app\//, { timeout: 10_000 });
      return;
    } catch {
      await p.waitForTimeout(msUntilNextTotpWindow() + 300);
    }
  }
  throw new Error("MFA falhou");
}


async function choose(p: Page, idDoTrigger: string, text: RegExp): Promise<string> {
  await p.locator(`#${idDoTrigger}`).click();
  const option = p.getByRole("option").filter({ hasText: text }).first();
  const name = (await option.textContent()) ?? "";
  await option.click();
  return name.trim();
}

async function main(): Promise<void> {
  fs.mkdirSync(DIR, { recursive: true });
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 950 }, locale: "pt-BR" })).newPage();
  await loginAdmin(p);


  console.info("\n[1] cadastrando credencial do provedor pela tela");
  await p.goto(`${BASE}/app/ai/credentials`);
  await p.waitForLoadState("networkidle");
  const label = `OpenAI prova real ${Date.now()}`;
  const buttonNew = p.getByRole("button", { name: /nova credencial|adicionar|cadastrar/i }).first();
  if (await buttonNew.count()) await buttonNew.click();
  await p.waitForTimeout(700);

  const fieldLabel = p.locator("#cred-label");
  await fieldLabel.waitFor({ state: "visible", timeout: 15_000 });
  await fieldLabel.fill(label);
  const triggerProvider = p.locator("#cred-provider");
  await triggerProvider.waitFor({ state: "visible", timeout: 15_000 });
  await triggerProvider.click();
  await p.getByRole("option").filter({ hasText: /openai/i }).first().click();
  await p.waitForTimeout(300);
  const providerInScreen = (await triggerProvider.textContent())?.trim();
  if (!/openai/i.test(providerInScreen ?? "")) {
    throw new Error(`provider nao trocou para OpenAI (tela mostra "${providerInScreen}")`);
  }
  const fieldKey = p.locator('input[type="password"], input[id*="key" i], input[name*="key" i]').first();
  await fieldKey.fill(KEY!);
  await p.screenshot({ path: `${DIR}/w1-ia-01-credencial.png`, fullPage: true });
  await p.getByRole("button", { name: /salvar|criar|adicionar/i }).last().click();
  await p.waitForTimeout(4000);
  console.info(`    tela apos salvar: ${(await p.locator("main").innerText()).slice(0, 260).replace(/\n/g, " | ")}`);


  const validate = p.getByRole("button", { name: /validar|testar/i }).first();
  if (await validate.count()) {
    await validate.click();
    await p.waitForTimeout(9000);
    console.info(`    apos validar: ${(await p.locator("main").innerText()).slice(0, 300).replace(/\n/g, " | ")}`);
  }
  await p.screenshot({ path: `${DIR}/w1-ia-02-credencial-validada.png`, fullPage: true });


  console.info("\n[2] criando o agente com modelo real");
  await p.goto(`${BASE}/app/ai/agents/new`);
  await p.waitForLoadState("networkidle");
  const name = `Recepcao IA Real ${Date.now()}`;
  await p.locator("#name").fill(name);
  await p.locator("textarea").first().fill(
    "Voce e a recepcao de uma clinica. Quando perguntarem sobre oportunidades, negocios ou clientes em aberto, USE as ferramentas disponiveis para consultar antes de responder. Responda em portugues, curto.",
  );
  await choose(p, "provider", /openai/i);
  await p.waitForTimeout(1200);
  const templateChosen = await choose(p, "model", new RegExp(TEMPLATE, "i"));
  const credChosen = await choose(p, "credential_id", new RegExp(label.slice(0, 18), "i"));
  const numberChosen = await choose(p, "channel_session_id", /./);
  console.info(`    modelo="${templateChosen}" credencial="${credChosen}" numero="${numberChosen}"`);

  await p.getByTestId("switch-pacote-vender").click();
  const connected = await p.getByTestId("consumo-teto").textContent();
  console.info(`    capacidades ligadas: ${connected}`);
  await p.screenshot({ path: `${DIR}/w1-ia-03-agente-preenchido.png`, fullPage: true });

  await p.getByRole("button", { name: /criar agent/i }).click();
  await p.waitForURL(/\/app\/ai\/agents\/[0-9a-f-]{36}/, { timeout: 40_000 });
  const idDoAgent = p.url().split("/").pop()!;
  console.info(`    agente criado: ${idDoAgent}`);


  console.info("\n[3] disparando um turno com a IA de verdade");
  await p.getByRole("tab", { name: /teste/i }).click();
  await p.waitForTimeout(1200);
  const message = p.locator("textarea").first();
  await message.fill("Oi! Quais oportunidades estao abertas no funil hoje?");
  await p.screenshot({ path: `${DIR}/w1-ia-04-teste-antes.png`, fullPage: true });
  await p.getByRole("button", { name: /executar|rodar|testar|enviar/i }).first().click();


  for (let i = 0; i < 40; i++) {
    await p.waitForTimeout(3000);
    const text = await p.locator("main").innerText();
    if (/resposta|tokens|custo|erro|falhou|handoff/i.test(text) && !/executando|rodando/i.test(text)) break;
  }
  const result = (await p.locator("main").innerText()).slice(0, 1200);
  console.info(`    resultado do turno:\n${result}`);
  await p.screenshot({ path: `${DIR}/w1-ia-05-teste-resultado.png`, fullPage: true });


  console.info("\n[4] o painel de capacidades enxerga o que a IA fez?");
  await p.getByRole("tab", { name: /capacidades/i }).click();
  await p.waitForTimeout(3000);
  const panel = await p.getByTestId("uso-das-capacidades").innerText().catch(() => "(painel nao renderizou)");
  console.info(panel.slice(0, 900));
  await p.screenshot({ path: `${DIR}/w1-ia-06-uso-real.png`, fullPage: true });

  console.info(`\nAGENTE=${idDoAgent}`);
  await b.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
