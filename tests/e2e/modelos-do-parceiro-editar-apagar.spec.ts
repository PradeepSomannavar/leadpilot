import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const PORT = 3998;
const URL_OF_DOUBLE = `http://127.0.0.1:${PORT}`;
const ACCOUNT = "ACC-E2E-MODELOS";
const HAS_DOUBLE = process.env.ZERNIO_API_BASE_URL === URL_OF_DOUBLE && process.env.ZERNIO_ACCOUNT_ID === ACCOUNT;

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/modelos-do-parceiro");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
  admin_totp?: { secret: string };
}

type Template = { name: string; language: string; status: string; category: string; components: unknown[] };
const NAME = "recordatorio_e2e_modelos";
const TEXT_APPROVED = "Hola! Sale ₲125.000, con envío gratis. ¿Te lo reservamos?";
const TEXT_NEW = "Hola! Ahora sale ₲150.000, con envío gratis. ¿Te lo reservamos?";

const templates = new Map<string, Template>();
const received: { metodo: string; caminho: string; corpo: unknown }[] = [];
let server: http.Server | null = null;

function doubleOfProvider(): http.Server {
  return http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (c) => (bruto += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", URL_OF_DOUBLE);
      const body = bruto ? JSON.parse(bruto) : null;
      received.push({ metodo: req.method ?? "", caminho: url.pathname, corpo: body });
      const responde = (status: number, json: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(json));
      };
      const name = decodeURIComponent(url.pathname.replace(/^\/v1\/whatsapp\/templates\/?/, ""));
      if (req.method === "GET") return responde(200, { templates: [...templates.values()] });
      if (req.method === "PATCH" && templates.has(name)) {
        const m = templates.get(name)!;
        const newValue = { ...m, status: "PENDING", components: (body as { components: unknown[] }).components };
        templates.set(name, newValue);
        return responde(200, { success: true, template: newValue });
      }
      if (req.method === "DELETE" && templates.has(name)) {
        templates.delete(name);
        return responde(200, { success: true });
      }
      return responde(404, { success: false, error: "not found" });
    });
  });
}

async function loginWithTotp(page: Page, email: string, password: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click({ timeout: 15_000 });
  await page.waitForURL(/\/login\/mfa/);
  if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  await page.locator('input[aria-label="Dígito 1"]').click({ timeout: 15_000 });
  await page.keyboard.type(generateTotp(secret), { delay: 40 });
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

test.describe("screen-mediated channel models", () => {
  test.skip(!HAS_DOUBLE, `precisa do dublê do provedor: ZERNIO_API_BASE_URL=${URL_OF_DOUBLE} ZERNIO_ACCOUNT_ID=${ACCOUNT}`);
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let creds: Creds;
  let sessionId = "";

  test.beforeAll(async () => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    templates.set(NAME, {
      name: NAME,
      language: "es",
      status: "APPROVED",
      category: "MARKETING",
      components: [
        { type: "BODY", text: TEXT_APPROVED },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Sí, lo quiero" }, { type: "URL", text: "View", url: "https://loja.example/produto" }] },
      ],
    });
    server = doubleOfProvider();
    await new Promise<void>((ok) => server!.listen(PORT, "127.0.0.1", ok));
    const { data: date, error } = await admin
      .from("channel_sessions")
      .insert({
        organization_id: creds.org_id,
        provider: "zernio",
        zernio_account_id: ACCOUNT,
        webhook_path_token: `e2e-modelos-${Date.now()}`,
        webhook_secret_encrypted: "\\x00",
        display_name: "Número E2E",
        phone_number: "+5511900000999",
        status: "WORKING",
      })
      .select("id")
      .single();
    if (error) throw new Error(`sessão do parceiro: ${error.message}`);
    sessionId = (date as { id: string }).id;
  });

  test.afterAll(async () => {
    if (sessionId) {
      await admin.from("meta_templates").delete().eq("channel_session_id", sessionId);
      await admin.from("channel_sessions").delete().eq("id", sessionId);
    }
    await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
  });

  test("⭐ see how on WhatsApp, edit starting from approved and delete with confirmation", async ({ page }) => {
    await loginWithTotp(page, creds.users.admin!.email, creds.password, creds.admin_totp!.secret);
    await page.goto("/app/connections?aba=parceiro&sub=templates");

    await page.getByRole("button", { name: "Sync", exact: true }).click();
    const row = page.getByRole("button", { name: new RegExp(NAME) });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    const open = page.locator(`[data-modelo-aberto="${NAME}"]`);
    const preview = open.locator("[data-previa-do-modelo]");
    await expect(preview).toContainText(TEXT_APPROVED);
    await expect(preview).toContainText("Sí, lo quiero");
    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE, "01-previa-como-no-whatsapp.png"), fullPage: true });

    await open.getByRole("button", { name: "Edit" }).click();
    const form = page.locator('[data-formulario-do-modelo="editar"]');
    await expect(form).toBeVisible();
    await expect(form.getByLabel("Template name")).toBeDisabled();
    const body = form.getByLabel("Content");
    await expect(body).toHaveValue(TEXT_APPROVED);
    await body.fill(TEXT_NEW);
    await expect(form.locator("[data-previa-do-modelo]")).toContainText("₲150.000");
    await page.screenshot({ path: path.join(EVIDENCE, "02-editando.png"), fullPage: true });
    await form.getByRole("button", { name: "Save and submit for review" }).click();
    await expect(form).toBeHidden({ timeout: 30_000 });

    const patch = received.find((r) => r.metodo === "PATCH");
    expect(patch?.caminho, "a edição chegou ao provedor").toBe(`/v1/whatsapp/templates/${NAME}`);
    const sent = JSON.stringify(patch?.corpo);
    expect(sent, "com o texto novo").toContain("₲150.000");
    expect(sent, "e sem perder o botão de link").toContain("https://loja.example/produto");
    await expect(page.getByRole("button", { name: new RegExp(NAME) })).toContainText("PENDING", { timeout: 30_000 });

    const panel = page.locator(`[data-modelo-aberto="${NAME}"]`);
    if (!(await panel.isVisible())) await page.getByRole("button", { name: new RegExp(NAME) }).click();
    await panel.getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("não dá para desfazer");
    await page.screenshot({ path: path.join(EVIDENCE, "03-confirmar-apagar.png"), fullPage: true });
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    expect(received.some((r) => r.metodo === "DELETE" && r.caminho === `/v1/whatsapp/templates/${NAME}`)).toBe(true);
    await expect(page.getByRole("button", { name: new RegExp(NAME) })).toHaveCount(0, { timeout: 30_000 });
    await page.screenshot({ path: path.join(EVIDENCE, "04-apagado.png"), fullPage: true });
  });
});
