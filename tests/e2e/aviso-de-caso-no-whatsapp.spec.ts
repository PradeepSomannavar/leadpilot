import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "casos-vivos", "aviso");
const WAIT = 60_000;

const NUMERODAEQUIPE = "+5531988887777";

interface credentials {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
  escalacao: { conversation_id: string; contact_id: string; case_id: string };
}

const credentialsLocal1 = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function fillsLogin(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await expect(page.locator("#email")).toBeVisible({ timeout: WAIT });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

async function loginSimple(page: Page, email: string): Promise<void> {
  let last = "";
  for (let attempt = 1; attempt <= 4; attempt++) {
    await fillsLogin(page, email);
    try {
      await page.waitForURL(/\/app(\/|$)/, { timeout: 25_000 });
      return;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      await page.waitForTimeout(1_500 * attempt);
    }
  }
  throw new Error(`login de ${email} falhou nas 4 tentativas — última: ${last}`);
}

async function loginwithTotp(page: Page, email: string, secret: string): Promise<void> {
  await fillsLogin(page, email);
  await page.waitForURL(/\/login\/mfa/, { timeout: WAIT });
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await page.reload();
      await page.waitForURL(/\/login\/mfa/, { timeout: WAIT });
    }
    const firstDigit = page.locator('input[aria-label="Dígito 1"]');
    await expect(firstDigit).toBeEnabled({ timeout: WAIT });
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await firstDigit.click();
    await page.keyboard.type(generateTotp(secret), { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 30_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("a verificação em duas etapas não passou em 3 tentativas");
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

function secretInternal(): string {
  const secret = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado no ambiente");
  return secret;
}

test.describe("case notice on WhatsApp", () => {
  test.afterAll(async () => {
    await admin.from("entregas_de_aviso_de_caso").delete().eq("organization_id", credentialsLocal1.org_id);
    await admin.from("config_aviso_de_caso").delete().eq("organization_id", credentialsLocal1.org_id);
  });

  test("the screen of a new installation: who enters, what they refuse and why", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    expect(credentialsLocal1.admin_totp?.secret, "o seed tem de gravar admin_totp").toBeTruthy();

    await loginSimple(page, credentialsLocal1.users.manager!.email);
    await page.goto("/app/ai/cases/avisos");
    await expect(
      page,
      "um manager não pode abrir a tela que escolhe o número e manda dado de cliente",
    ).toHaveURL(/\/403/, { timeout: WAIT });
    await expect(page.getByRole("heading", { name: "WhatsApp alert" })).toHaveCount(0);
    await capture(page, "10-manager-nao-entra");
    await page.context().clearCookies();

    await loginwithTotp(page, credentialsLocal1.users.admin!.email, credentialsLocal1.admin_totp!.secret);
    await page.goto("/app/ai/cases/avisos");
    await expect(page.getByRole("heading", { name: "WhatsApp alert" })).toBeVisible({
      timeout: WAIT,
    });
    await capture(page, "20-tela-do-aviso");

    const alert = page.getByTestId("alerta-sem_endereco_publico");
    await expect(
      alert,
      "sem endereço público o aviso não pode ser ligado — e a tela tem de dizer isso",
    ).toBeVisible({ timeout: WAIT });
    await expect(alert).toContainText("This system doesn't have an internet address yet");
    await expect(alert).toContainText(/o link do aviso não abriria nada/i);
    const order = await page.evaluate(() => {
      const a = document.querySelector('[data-testid="alertas-do-aviso"]');
      const field = document.querySelector("#conexao");
      if (!a || !field) return null;
      return (a.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });
    expect(order, "o formulário tem de vir DEPOIS dos alertas").toBe(true);

    const switchValue = page.getByRole("switch", { name: "Receive alerts on WhatsApp" });
    await expect(switchValue).toBeDisabled();
    const responseWhatsApp = page.getByRole("switch", { name: "Reply to cases from this WhatsApp" });
    await expect(responseWhatsApp).toBeDisabled();
    await expect(
      page.getByText(/Os avisos podem sair fora do horário comercial/),
      "a decisão de mandar fora do horário é do dono e mora na tela, não num comentário",
    ).toBeVisible();

    await page.locator("#telefone").fill("+5531");
    await expect(page.getByTestId("telefone-invalido")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Salvar$/ })).toBeDisabled();
    await page.locator("#telefone").fill(NUMERODAEQUIPE);
    await expect(page.getByTestId("telefone-invalido")).toHaveCount(0);

    await expect(
      page.getByText(
        "Listed here are the numbers that can send a message at any time and the official numbers that already have an approved template with one variable.",
      ),
    ).toBeVisible();
    await page.locator("#conexao").click();
    const options = page.getByRole("option");
    await expect(options.first()).toBeVisible({ timeout: WAIT });
    await options.first().click();
    await expect(page.getByRole("button", { name: /^Salvar$/ })).toBeEnabled();

    await expect(
      page.getByText(/O teste manda uma mensagem de verdade e conta no limite diário/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Enviar aviso de teste/ })).toBeDisabled();

    await page.getByRole("button", { name: /^Salvar$/ }).click();
    await expect(page.getByText("Alert saved.").first()).toBeVisible({ timeout: WAIT });
    await expect(responseWhatsApp).toHaveAttribute("aria-checked", "false");
    await capture(page, "30-configurado-mas-recusado");

    await expect(responseWhatsApp).toBeEnabled();
    await responseWhatsApp.click();
    await expect(responseWhatsApp).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: /^Salvar$/ }).click();
    await expect(page.getByText("Alert saved.").first()).toBeVisible({ timeout: WAIT });
    await expect(responseWhatsApp).toHaveAttribute("aria-checked", "true");
    await capture(page, "35-resposta-pelo-whatsapp-habilitada");

    await page.getByRole("button", { name: /Enviar aviso de teste/ }).click();
    await expect(
      page.getByText(/endereço público do sistema ainda não foi configurado/i).first(),
      "a recusa do teste tem de dizer o que fazer, não só que falhou",
    ).toBeVisible({ timeout: WAIT });
    await capture(page, "40-teste-recusado-com-motivo");

    const measurement = await page.evaluate(() => {
      const save = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Save",
      );
      const field = document.querySelector("#telefone") as HTMLElement | null;
      if (!save || !field) return null;
      const r = save.getBoundingClientRect();
      const style = getComputedStyle(save);
      return {
        salvar: {
          x: Math.round(r.x),
          largura: Math.round(r.width),
          altura: Math.round(r.height),
          visivel: save.offsetParent !== null,
          fonte: style.fontFamily,
          fundo: style.backgroundColor,
        },
        campoLargura: Math.round(field.getBoundingClientRect().width),
        rolagemHorizontal:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        janela: window.innerWidth,
      };
    });
    expect(measurement, "o formulário tem de estar no DOM").not.toBeNull();
    const m = measurement!;
    expect(m.salvar.visivel, "o botão Salvar não está alcançável").toBe(true);
    expect(m.salvar.altura).toBeGreaterThanOrEqual(32);
    expect(m.salvar.x + m.salvar.largura).toBeLessThanOrEqual(m.janela);
    expect(m.rolagemHorizontal, "a tela do aviso não pode rolar para o lado").toBeLessThanOrEqual(0);
    expect(m.salvar.fonte).toMatch(/Atkinson/i);
    expect(m.salvar.fundo).not.toBe("rgba(0, 0, 0, 0)");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const inPhone = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(inPhone, "em 390px a tela do aviso não pode rolar para o lado").toBeLessThanOrEqual(0);
    await capture(page, "50-telefone");
    await page.setViewportSize({ width: 1440, height: 1000 });

    const text = (await page.locator("main").innerText()).toLowerCase();
    for (const prohibited of [
      "config_aviso_de_caso",
      "channel_session_id",
      "sem_endereco_publico",
      "undefined",
      "null",
      "waha",
      "http://",
    ])
      expect(text, `jargão "${prohibited}" visível na tela`).not.toContain(prohibited);

    const called = await admin
      .from("config_aviso_de_caso")
      .update({ ligado: true })
      .eq("organization_id", credentialsLocal1.org_id);
    expect(called.error?.message ?? null, "não consegui ligar o aviso no banco").toBeNull();

    const { data: configuration } = await admin
      .from("config_aviso_de_caso")
      .select("channel_session_id")
      .eq("organization_id", credentialsLocal1.org_id)
      .single();
    const channelId = (configuration as { channel_session_id: string | null } | null)?.channel_session_id;
    expect(channelId, "a configuração salva pela tela não tem conexão — o passo anterior não pegou").toBeTruthy();
    const { data: channelbefore } = await admin
      .from("channel_sessions")
      .select("id, status")
      .eq("id", channelId!)
      .single();
    const channel = channelbefore as { id: string; status: string };
    await admin.from("channel_sessions").update({ status: "WORKING" }).eq("id", channel.id);

    const casonew = await admin
      .from("agent_cases")
      .insert({
        organization_id: credentialsLocal1.org_id,
        conversation_id: credentialsLocal1.escalacao.conversation_id,
        status: "awaiting_human",
        title: `Caso do aviso ${Date.now()}`,
        summary: "Cliente pediu algo fora da política.",
        blocker: "precisa de alguém com alçada",
        source: "agent",
      })
      .select("id")
      .single();
    expect(casonew.error?.message ?? null, "não consegui abrir o caso").toBeNull();
    const caseId = (casonew.data as { id: string }).id;

    try {
      const dreno = await page.request.post("/api/v1/cron/event-log-drain", {
        headers: { authorization: `Bearer ${secretInternal()}` },
      });
      expect(dreno.status(), "o dreno tem de responder 200").toBe(200);

      await expect
        .poll(
          async () => {
            const { data: date } = await admin
              .from("entregas_de_aviso_de_caso")
              .select("status, erro_codigo")
              .eq("organization_id", credentialsLocal1.org_id)
              .eq("case_id", caseId)
              .maybeSingle();
            return (date as { status: string; erro_codigo: string | null } | null) ?? null;
          },
          { timeout: 30_000, message: "a tentativa de aviso tem de virar linha, mesmo recusada" },
        )
        .toEqual({ status: "falhou", erro_codigo: "sem_endereco_publico" });

      await page.reload();
      await expect(page.getByTestId("lista-de-entregas")).toBeVisible({ timeout: WAIT });
      await expect(
        page.getByText(/endereço público do sistema ainda não foi configurado/i).first(),
        "a lista de entregas tem de explicar por que aquele aviso não saiu",
      ).toBeVisible({ timeout: WAIT });
      await capture(page, "60-entrega-recusada-na-tela");
    } finally {
      await admin.from("entregas_de_aviso_de_caso").delete().eq("case_id", caseId);
      await admin.from("agent_cases").delete().eq("id", caseId);
      await admin
        .from("channel_sessions")
        .update({ status: channel.status })
        .eq("id", channel.id);
    }
  });
});
