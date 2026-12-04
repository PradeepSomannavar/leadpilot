













// Fresh-install owner credentials are created by scripts/bootstrap-owner.ts.
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { PROVEDOR_POR_ID } from "@/lib/ai/pontos/provedores";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const OWNER_EMAIL = "dono@qa.local";
const OWNER_PASSWORD = "QaVps!2026#Dono";
const OWNER_STATE_PATH = path.join(process.cwd(), ".e2e-owner.json");
const EVIDENCE_DIR = path.join(process.cwd(), "evidence/vps-qa");

const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);




















async function orgRow(): Promise<{
  id: string;
  display_name: string;
  timezone: string | null;
  onboarded_at: string | null;
  onboarding_state: Record<string, unknown> | null;
}> {
  const { data: users, error: errorUsers } = await svc.auth.admin.listUsers();
  if (errorUsers) throw errorUsers;
  const ownerLocal = users?.users.find((u) => u.email === OWNER_EMAIL);
  if (!ownerLocal) {
    throw new Error(
      `esta suite APAGA dados da organizacao que resolver aqui, e nao achou o dono ` +
        `(${OWNER_EMAIL}). Sem saber em quem mexer, ela para — escolher "a primeira" ` +
        `ja custou o onboarding e a sessao de WhatsApp de uma instalacao real.`,
    );
  }

  const { data: bond, error: errorBond } = await svc
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", ownerLocal.id)
    .is("revoked_at", null)
    .limit(1)
    .single();
  if (errorBond) throw errorBond;

  const { data: date, error } = await svc
    .from("organizations")
    .select("id, display_name, timezone, onboarded_at, onboarding_state")
    .eq("id", (bond as { organization_id: string }).organization_id)
    .single();
  if (error) throw error;
  return date as never;
}

async function snap(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`), fullPage: true });
}

async function login(page: Page, password = OWNER_PASSWORD): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(OWNER_EMAIL);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.describe("J1 — owner onboarding in a fresh installation", () => {
  test.beforeAll(async () => {


    const org = await orgRow();
    await svc
      .from("organizations")
      .update({ onboarding_state: {}, onboarded_at: null })
      .eq("id", org.id);
    await svc.from("ai_agents").delete().eq("organization_id", org.id);
    await svc.from("channel_sessions").delete().eq("organization_id", org.id);

    const { data: users } = await svc.auth.admin.listUsers();
    const owner = users?.users.find((u) => u.email === OWNER_EMAIL);
    if (owner) {
      const { data: factors } = await svc.auth.admin.mfa.listFactors({ userId: owner.id });
      for (const f of factors?.factors ?? []) {
        await svc.auth.admin.mfa.deleteFactor({ id: f.id, userId: owner.id });
      }
    }
    if (fs.existsSync(OWNER_STATE_PATH)) fs.rmSync(OWNER_STATE_PATH);



    const wahaBase = process.env.WAHA_API_BASE_URL;
    const wahaKey = process.env.WAHA_API_KEY;
    if (wahaBase && wahaKey) {
      const res = await fetch(`${wahaBase}/api/sessions?all=true`, {
        headers: { "X-Api-Key": wahaKey },
      }).catch(() => null);
      const sessions = res?.ok ? ((await res.json()) as Array<{ name: string }>) : [];
      for (const s of sessions) {
        if (!s.name.startsWith("org_")) continue;
        await fetch(`${wahaBase}/api/sessions/${s.name}`, {
          method: "DELETE",
          headers: { "X-Api-Key": wahaKey },
        }).catch(() => null);
      }
    }
  });

  test("J1.2 wrong password → clear message, no stack", async ({ page }) => {
    await login(page, "senha-errada-123");
    await expect(page.getByText(/email ou senha incorretos/i)).toBeVisible({ timeout: 10_000 });
    const body = await page.locator("body").innerText();
    expect(body).not.toMatch(/error:|stack|exception/i);
    await snap(page, "j1.2-senha-errada");
  });

  test("J1.1 bootstrap login crashes in wizard (org without onboarded_at)", async ({ page }) => {
    const before = await orgRow();
    expect(before.onboarded_at).toBeNull();
    await login(page);
    await page.waitForURL(/\/onboarding/, { timeout: 20_000 });
    await expect(page).toHaveURL(/\/onboarding\/welcome/);
    await snap(page, "j1.1-welcome");
  });

  test("J1.12 /app/inbox before completing → return to onboarding", async ({ page }) => {
    await login(page);
    await page.waitForURL(/\/onboarding/);
    await page.goto("/app/inbox");
    await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
  });

  test("J1.3 + J1.4 welcome: mandatory terms; save name/timezone and move forward", async ({ page }) => {
    await login(page);
    await page.waitForURL(/\/onboarding\/welcome/);


    const continueValue = page.getByRole("button", { name: /continuar/i });
    await expect(continueValue).toBeDisabled();


    await page.locator("#display_name").fill("Loja QA VPS");
    await page.locator("#timezone").click();

    await page.locator("#timezone").evaluate((trigger) => {
      const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
      const text = walker.nextNode();
      if (!text?.parentNode) throw new Error("O fuso selecionado não tem texto");
      const translated = document.createElement("font");
      translated.textContent = text.textContent;
      text.parentNode.replaceChild(translated, text);
    });
    await page.getByRole("option", { name: "Los Angeles", exact: true }).click();
    await expect(page.locator('input[name="timezone"]')).toHaveValue("America/Los_Angeles");
    await page.locator("#timezone").click();
    await page.getByRole("option", { name: "São Paulo, Rio, Brasília, South and Southeast", exact: true }).click();
    await expect(page.locator('input[name="timezone"]')).toHaveValue("America/Sao_Paulo");
    await page.locator('input[type="checkbox"]').check();
    await expect(continueValue).toBeEnabled();
    await continueValue.click();
    await page.waitForURL(/\/onboarding\/connect-whatsapp/, { timeout: 20_000 });
    await snap(page, "j1.4-connect-whatsapp");

    const org = await orgRow();
    expect(org.display_name).toBe("Loja QA VPS");
    expect(org.timezone).toBe("America/Sao_Paulo");
    expect((org.onboarding_state as { welcome?: unknown })?.welcome).toBeTruthy();
  });

  test("J1.5 WAHA active → QR code actually appears", async ({ page }) => {
    await login(page);
    await page.waitForURL(/\/onboarding\/connect-whatsapp/);





    await page.getByTestId("forma-qr").locator("input").click();




    await expect(page.getByText(/ainda não subiu/i)).toHaveCount(0);


    const qr = page.locator('img[src*="/whatsapp/qr"]');
    await expect(qr).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(async () => qr.evaluate((el: HTMLImageElement) => el.naturalWidth), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
    await snap(page, "j1.5-qr-visivel");
  });

  test("J1.11 + J1.6 abandons and returns → resumes on the pending step; skip WhatsApp advances", async ({ page }) => {

    await login(page);
    await page.waitForURL(/\/onboarding\/connect-whatsapp/, { timeout: 20_000 });




    await page.getByRole("button", { name: /pular por enquanto/i }).click();
    await page.waitForURL(/\/onboarding\/setup-ai/, { timeout: 20_000 });
    await snap(page, "j1.6-setup-ai");
  });

  test("J1.7 keyless AI setup: creates the agent as a draft, says what’s missing and lets it continue", async ({ page }) => {










    await login(page);
    await page.waitForURL(/\/onboarding\/setup-ai/);

    await page.locator("#name").fill("Tomik QA");
    await page.getByRole("button", { name: /criar e continuar/i }).click();




    const orgOfOwner = await orgRow();
    const { data: org } = await svc
      .from("organizations")
      .select("settings")
      .eq("id", orgOfOwner.id)
      .maybeSingle();
    const chosen =
      (org?.settings as { llm?: { provider?: string } } | null)?.llm?.provider ?? "anthropic";







    const notice = page.getByRole("alert").filter({ hasText: /rascunho/i });
    await expect(notice).toBeVisible({ timeout: 20_000 });
    await expect(notice).toContainText(PROVEDOR_POR_ID.get(chosen)?.rotulo ?? chosen);
    await snap(page, "j1.7-sem-chave-rascunho");


    await notice.getByRole("button", { name: /continuar sem publicar/i }).click();




    await page.waitForURL(/\/onboarding\/funil/, { timeout: 20_000 });
    await snap(page, "j1.7-funil");

    const { data: agents } = await svc
      .from("ai_agents")
      .select("id, name, is_active, is_default, published_version_id")
      .eq("organization_id", orgOfOwner.id);
    expect(agents?.length).toBe(1);
    expect(agents?.[0]).toMatchObject({
      name: "Tomik QA",
      is_active: true,
      is_default: true,
      published_version_id: null,
    });




    const { data: versions } = await svc
      .from("ai_agent_versions")
      .select("id")
      .eq("agent_id", agents?.[0]?.id ?? "");
    expect(versions?.length).toBe(0);



    const after = await orgRow();
    expect(
      (after.onboarding_state as { ai?: { agent_id?: string } } | null)?.ai?.agent_id,
    ).toBe(agents?.[0]?.id);
  });

  test("J1.26 where he organizes: without an employee on the air, he offers a ready-made table and lets it continue", async ({ page }) => {




    await login(page);
    await page.waitForURL(/\/onboarding\/funil/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /onde ele organiza seus clientes/i })).toBeVisible();
    await expect(page.getByText(/ainda não está no ar/i)).toBeVisible();
    await expect(page.getByText(/isso não trava nada/i)).toBeVisible();



    const nameOfBoard = await page.getByLabel("Board name").inputValue();
    const columns = await page.getByLabel(/^Nome da coluna \d+$/).evaluateAll((els) =>
      els.map((e) => (e as HTMLInputElement).value),
    );
    expect(nameOfBoard.trim()).not.toBe("");
    expect(columns.length).toBeGreaterThan(0);
    await snap(page, "j1.26-funil-sem-ia");

    await page.getByRole("button", { name: /usar este quadro/i }).click();
    await page.waitForURL(/\/onboarding\/testar/, { timeout: 20_000 });

    const org = await orgRow();
    const pipelineLocal = (org.onboarding_state as { funil?: { pipeline_id?: string } } | null)?.funil;
    expect(pipelineLocal?.pipeline_id, "o passo do quadro ficou registrado").toBeTruthy();
    const { data: pipeline } = await svc
      .from("crm_pipelines")
      .select("name")
      .eq("organization_id", org.id)
      .eq("id", pipelineLocal?.pipeline_id ?? "")
      .maybeSingle();
    expect(pipeline?.name).toBe(nameOfBoard.trim());
    const { data: stages } = await svc
      .from("crm_stages")
      .select("name")
      .eq("organization_id", org.id)
      .eq("pipeline_id", pipelineLocal?.pipeline_id ?? "");
    for (const column of columns) {
      expect(stages?.map((e) => e.name), `a coluna "${column}" da tela foi gravada`).toContain(column.trim());
    }
  });

  test("J1.24 see him answer: the wizard does not end without showing the employee", async ({ page }) => {




    await login(page);
    await page.waitForURL(/\/onboarding\/testar/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /veja ele atender/i })).toBeVisible();





    //






    const notice = page.getByRole("status").filter({ hasText: /rascunho/i });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(/ainda não foi para o ar/i);
    await expect(notice).toContainText(/não responde mensagem/i);
    await snap(page, "j1.24-testar-rascunho");

    await page.getByRole("button", { name: /^continuar$/i }).click();
    await page.waitForURL(/\/onboarding\/invite-team/, { timeout: 20_000 });

    const org = await orgRow();
    expect((org.onboarding_state as { teste?: unknown })?.teste).toBeTruthy();
  });

  test("J1.8 invitation WITHOUT Resend: the UI cannot lie that it sent an email", async ({ page }) => {
    await login(page);
    await page.waitForURL(/\/onboarding\/invite-team/);

    await page.locator("#emails").fill("atendente@qa.local");
    await page.getByRole("button", { name: /enviar convites/i }).click();



    //





    await expect(page.getByText(/não envia e-mail/i).first()).toBeVisible({
      timeout: 15_000,
    });



    await expect(page.getByText(/convites? enviad/i)).toHaveCount(0);


    await expect(page.getByText("atendente@qa.local").first()).toBeVisible();
    const acceptUrl = (
      await page.locator("code", { hasText: /team\/accept-invite/ }).first().innerText()
    ).trim();
    expect(acceptUrl).toMatch(/\/team\/accept-invite\/.+/);
    fs.writeFileSync(
      path.join(process.cwd(), ".e2e-invite-url.json"),
      JSON.stringify({ email: "atendente@qa.local", accept_url: acceptUrl }, null, 2),
    );
    await snap(page, "j1.8-convite-sem-resend");


    await page.getByRole("button", { name: /^continuar$/i }).click();
    await page.waitForURL(/\/onboarding\/done/, { timeout: 20_000 });
  });

  test("J1.9 done → onboarded_at set and goes to inbox", async ({ page }) => {
    await login(page);
    await page.waitForURL(/\/onboarding\/done/);
    await snap(page, "j1.9-done-recap");

    await page.getByRole("button", { name: /começar a usar/i }).click();
    await page.waitForURL(/\/app\/inbox/, { timeout: 30_000 });

    const org = await orgRow();
    expect(org.onboarded_at).not.toBeNull();
  });

  test("J1.10 two-step verification: activates on screen and SEE recovery codes", async ({ page }) => {
    await login(page);
    await page.waitForURL(/\/app\//, { timeout: 30_000 });






    //



    await page.goto("/app/settings/security");
    await expect(page.getByText("Disabled")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /^ativar$/i }).click();







    await expect(page.locator("#mfa-title")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#mfa-title")).toHaveText(/verificação em duas etapas/i);
    await snap(page, "j1.10-mfa-ativar");

    await page.getByRole("button", { name: /iniciar configuração/i }).click();
    await expect(
      page.locator('img[alt="QR code para configurar autenticador"]'),
    ).toBeVisible({ timeout: 20_000 });


    await page.getByText(/não consegue escanear/i).click();
    const secret = (await page.locator("code").innerText()).trim();
    expect(secret.length).toBeGreaterThan(15);
    fs.writeFileSync(
      OWNER_STATE_PATH,
      JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD, totp_secret: secret }, null, 2),
    );


    for (let attempt = 0; attempt < 3; attempt++) {
      if (msUntilNextTotpWindow() < 4_000) await page.waitForTimeout(msUntilNextTotpWindow() + 300);
      await page.locator('input[aria-label="Dígito 1"]').click();
      await page.keyboard.type(generateTotp(secret), { delay: 40 });
      try {












        await expect(page.locator("#mfa-title")).toHaveText(/códigos de recuperação/i, {
          timeout: 8_000,
        });
        break;
      } catch {
        if (attempt === 2) throw new Error("MFA enroll não chegou aos recovery codes");

        await page.locator('input[aria-label="Dígito 1"]').click();
        for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
      }
    }




    await expect(page.getByText(/salve esses 10 códigos/i)).toBeVisible();
    const codes = page.locator("div.font-mono");
    await expect(codes).toHaveCount(10);
    await expect(page.getByRole("button", { name: /copiar todos/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /baixar \.txt/i })).toBeVisible();
    await snap(page, "j1.10-recovery-codes");

    await page.getByText(/salvei meus códigos/i).click();
    await page.getByRole("button", { name: /^concluir$/i }).click();











    //


    await page.waitForLoadState("networkidle");


    await expect(page.locator("#mfa-title")).toHaveCount(0, { timeout: 20_000 });





    await expect(page.getByText("Enabled", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^desligar$/i })).toBeVisible();
    await expect(page.getByText("Disabled", { exact: true })).toHaveCount(0);


    await expect(page.getByRole("link", { name: "Inbox", exact: true })).toBeVisible();
    await snap(page, "j1.10-verificacao-ativada");
  });

  test("J1.13 wizard does not reopen after completion", async ({ page }) => {

    const state = JSON.parse(fs.readFileSync(OWNER_STATE_PATH, "utf8")) as { totp_secret: string };
    await login(page);
    await page.waitForURL(/\/login\/mfa/, { timeout: 20_000 });
    if (msUntilNextTotpWindow() < 4_000) await page.waitForTimeout(msUntilNextTotpWindow() + 300);
    await page.locator('input[aria-label="Dígito 1"]').click();
    await page.keyboard.type(generateTotp(state.totp_secret), { delay: 40 });
    await page.waitForURL(/\/app\//, { timeout: 30_000 });

    await page.goto("/onboarding");
    await page.waitForURL(/\/app\/inbox/, { timeout: 15_000 });
  });
});
