import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";
import { expect, test, type Page } from "./helpers/test";

const WAIT = 60_000;
const EVIDENCE = path.join(process.cwd(), "evidence", "aviso-pelo-numero-oficial");
const suffix = String(Date.now()).slice(-6);
const session = randomUUID();
const template = randomUUID();
const MODELODUASVARIAVEIS = randomUUID();
const NOMEDACONEXAO = `Número oficial E2E ${suffix}`;
const NOMEDOMODELO = `aviso_equipe_e2e_${suffix}`;
const CORPODOMODELO = "🔔 Aviso da equipe\n\n{{1}}\n\nAbra o CRM para ver o detalhe.";
const NUMERODAEQUIPE = `+55319000${suffix.slice(-5)}`;

type credentials = E2eCredentials & { org_id: string };

const env = loadEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

test.describe("notify the team via the official number", () => {
  let credentialsLocal1 = readCredentials() as credentials;

  test.beforeAll(async () => {
    await admin.from("config_aviso_de_caso").delete().eq("organization_id", credentialsLocal1.org_id);
    const sessionLocal1 = await admin.from("channel_sessions").insert({
      id: session,
      organization_id: credentialsLocal1.org_id,
      provider: "meta_cloud",
      meta_phone_number_id: `e2e-aviso-${suffix}`,
      meta_waba_id: `e2e-conta-${suffix}`,
      display_name: NOMEDACONEXAO,
      webhook_secret_encrypted: "\\x00",
      status: "WORKING",
    });
    if (sessionLocal1.error) throw sessionLocal1.error;
    const templates = await admin.from("meta_templates").insert([
      {
        id: template,
        organization_id: credentialsLocal1.org_id,
        channel_session_id: session,
        waba_id: `e2e-conta-${suffix}`,
        name: NOMEDOMODELO,
        language: "pt_BR",
        status: "APPROVED",
        components: [{ type: "BODY", text: CORPODOMODELO }],
        contract_hash: "",
      },
      {
        id: MODELODUASVARIAVEIS,
        organization_id: credentialsLocal1.org_id,
        channel_session_id: session,
        waba_id: `e2e-conta-${suffix}`,
        name: `aviso_duas_variaveis_${suffix}`,
        language: "pt_BR",
        status: "APPROVED",
        components: [{ type: "BODY", text: "Oi {{1}}, aviso: {{2}}." }],
        contract_hash: "",
      },
    ]);
    if (templates.error) throw templates.error;
  });

  test.afterAll(async () => {
    await admin.from("config_aviso_de_caso").delete().eq("organization_id", credentialsLocal1.org_id);
    await admin.from("meta_templates").delete().in("id", [template, MODELODUASVARIAVEIS]);
    await admin.from("channel_sessions").delete().eq("id", session);
  });

  test("choose the official number, the model, save — and the model that is no longer in force stops the warning", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    credentialsLocal1 = { ...credentialsLocal1, ...(await loginAsAdmin(page, credentialsLocal1)) };
    await page.goto("/app/ai/cases/avisos");
    await expect(page.getByRole("heading", { name: "WhatsApp alert" })).toBeVisible({ timeout: WAIT });

    await page.locator("#telefone").fill(NUMERODAEQUIPE);
    await page.locator("#conexao").click();
    const option = page.getByRole("option", { name: `${NOMEDACONEXAO} · só modelo aprovado` });
    await expect(option, "o número oficial com modelo aprovado tem de ser oferecido").toBeVisible({
      timeout: WAIT,
    });
    await option.click();

    const block = page.getByTestId("bloco-do-modelo");
    await expect(block).toBeVisible();
    await expect(page.getByTestId("previa-do-modelo")).toContainText("{{1}}");
    await page.locator("#modelo").click();
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option").first()).toContainText(NOMEDOMODELO);
    await page.keyboard.press("Escape");
    await expect(block).toContainText("Cada aviso é uma mensagem cobrada");
    await capture(page, "10-oficial-com-modelo");

    await page.getByRole("button", { name: /^Salvar$/ }).click();
    await expect(page.getByText("Alert saved.").first()).toBeVisible({ timeout: WAIT });
    const saved = await admin
      .from("config_aviso_de_caso")
      .select("channel_session_id, modelo_id")
      .eq("organization_id", credentialsLocal1.org_id)
      .single();
    expect(saved.data).toEqual({ channel_session_id: session, modelo_id: template });

    await page.reload();
    await expect(page.getByTestId("previa-do-modelo"), "o modelo salvo volta na tela").toContainText(
      "Aviso da equipe",
      { timeout: WAIT },
    );
    await expect(page.getByTestId("alerta-oficial_sem_modelo")).toHaveCount(0);
    await capture(page, "20-salvo");

    await page.getByRole("button", { name: /Enviar aviso de teste/ }).click();
    const response = page.locator("[data-sonner-toast]").last();
    await expect(response).toBeVisible({ timeout: WAIT });
    await expect(response).toContainText(/ainda não tem um endereço público/i);
    await expect(response).not.toContainText(/só envia mensagens aprovadas/i);
    await capture(page, "30-teste-passa-do-canal");

    const review = await admin.from("meta_templates").update({ status: "PENDING" }).eq("id", template);
    expect(review.error?.message ?? null).toBeNull();
    await page.reload();
    const lock = page.getByTestId("alerta-oficial_sem_modelo");
    await expect(lock).toBeVisible({ timeout: WAIT });
    await expect(lock).toHaveAttribute("data-bloqueia", "sim");
    await expect(lock).toContainText("modelo dela com uma variável");
    await expect(page.locator("#conexao")).toContainText(NOMEDACONEXAO);
    await expect(page.getByTestId("conexao-sem-modelo")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Salvar$/ })).toBeDisabled();
    await expect(page.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeDisabled();
    await capture(page, "40-modelo-em-revisao-trava");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const scroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(scroll, "em 390px a tela do aviso não pode rolar para o lado").toBeLessThanOrEqual(0);
    await capture(page, "50-telefone");
  });
});
