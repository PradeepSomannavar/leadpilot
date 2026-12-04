import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";

import { STRIPE_API_BASE, STRIPE_VERSION } from "@/lib/cobranca/provedores/stripe";

import { esperarARevelacaoNasCargas, test, expect, type BrowserContext } from "./helpers/test";
import { lerChaveStripeDeTeste } from "./helpers/chave-stripe-de-teste";
import {
  assinaturaDe, criarPessoa, db, drenarAte, entrar, estadoDaOrg, fotografarChaves, inserir, restaurarChaves, type FotoDasChaves,
} from "./helpers/cobranca";

const READING = lerChaveStripeDeTeste(process.env.STRIPE_TEST_SECRET_KEY);
const KEY = READING.tipo === "teste" ? READING.chave : "";
const APP = process.env.NEXT_PUBLIC_APP_URL ?? "";
const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/cobranca-revendedor";

test.use({ trace: "off", baseURL: APP });

function ofEnvE2E(name: string): string {
  const row = readFileSync(".env.e2e", "utf8").split("\n").find((l) => l.startsWith(`${name}=`));
  return (row ?? `${name}=`).slice(name.length + 1).trim();
}

async function stripe<T>(metodo: "GET" | "POST" | "DELETE", path: string, body?: Record<string, string>): Promise<T> {
  const r = await fetch(`${STRIPE_API_BASE}${path}`, {
    method: metodo,
    headers: {
      authorization: `Bearer ${KEY}`,
      "stripe-version": STRIPE_VERSION,
      ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: body ? new URLSearchParams(body).toString() : undefined,
  });
  const json = (await r.json()) as T & { error?: { code?: string } };
  if (!r.ok) throw new Error(`Stripe ${metodo} ${path.split("?")[0]} → ${r.status} ${json.error?.code ?? ""}`);
  return json;
}

test.describe("billing — against Stripe for real, in test mode", () => {
  test.describe.configure({ timeout: 480_000 });
  test.skip(READING.tipo === "ausente", "exige STRIPE_TEST_SECRET_KEY (chave de TESTE da Stripe) no ambiente");

  test.beforeAll(() => {
    if (ofEnvE2E("COBRANCA_API_BASE_URL_TESTE") !== "") throw new Error("O .env.e2e aponta a cobrança para o dublê: esvazie COBRANCA_API_BASE_URL_TESTE e rode pnpm e2e:build.");
    if (!ofEnvE2E("NEXT_PUBLIC_APP_URL").startsWith("https://")) throw new Error("NEXT_PUBLIC_APP_URL precisa ser a URL https do túnel: a Stripe só entrega aviso em https.");
  });

  test("the owner connects; the customer signs, delays, pays, opens the portal and cancels at the end", async ({ page, browser, request }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    const photo: FotoDasChaves = await fotografarChaves();
    const people: string[] = [];
    const orgs: string[] = [];
    const contexts: BrowserContext[] = [];
    let customer: string | null = null;
    let emailB: string | null = null;
    let endpointId: string | null = null;
    let planId: string | null = null;
    let failure: unknown;
    try {
      const owner = await criarPessoa("stripe-dono", suffix);
      const adminB = await criarPessoa("stripe-admin-b", suffix);
      emailB = adminB.email;
      people.push(owner.id, adminB.id);
      const now = new Date().toISOString();
      const orgOwner = await inserir("organizations", { slug: `stripe-dono-${suffix}`, display_name: `Dono ${suffix}`, legal_name: "Owner", onboarded_at: now });
      const orgB = await inserir("organizations", { slug: `stripe-b-${suffix}`, display_name: `Assinante ${suffix}`, legal_name: "Assinante", onboarded_at: now });
      orgs.push(orgOwner, orgB);
      const v = await db.from("user_organizations").insert([
        { organization_id: orgOwner, user_id: owner.id, role: "admin", accepted_at: now },
        { organization_id: orgB, user_id: adminB.id, role: "admin", accepted_at: now },
      ]);
      if (v.error) throw v.error;
      const pa = await db.from("platform_admins").insert({ user_id: owner.id, granted_by: owner.id, scope: "full", mfa_required: false, reason: "E2E Stripe real" });
      if (pa.error) throw pa.error;
      const league = await db.from("platform_config").upsert({ chave: "MODULO_COBRANCA", valor: "ligado", eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" });
      if (league.error) throw league.error;

      await entrar(page, owner.email);
      const connection = await page.request.post("/api/v1/admin/cobranca/conexao", { data: { provedor: "stripe", chave: KEY } });
      expect(connection.status(), "a conexão com a Stripe real falhou").toBe(200);
      expect(((await connection.json()) as { data: unknown }).data).toEqual({ modo: "teste", webhook: "automatico", publicadas: 0 });
      await page.goto("/admin/cobranca");
      await expect(page.getByText("TEST MODE").first()).toBeVisible();
      expect((await page.content()).includes(KEY), "a chave apareceu na página").toBe(false);
      const endpoints = await stripe<{ data: Array<{ id: string; url: string; enabled_events: string[] }> }>("GET", "/webhook_endpoints?limit=100");
      const our = endpoints.data.find((e) => e.url === `${APP}/api/v1/webhooks/cobranca/stripe`);
      if (!our) throw new Error("o webhook não foi registrado na conta de teste");
      endpointId = our.id;
      expect(our.enabled_events).toContain("invoice.paid");
      expect(our.enabled_events).not.toContain("invoice.created");

      const plan = await page.request.post("/api/v1/admin/cobranca/planos", { data: { nome: `Stripe real ${suffix}`, preco_cents: 4990, intervalo: "mes", trial_dias: 3 } });
      expect(plan.ok(), await plan.text()).toBe(true);
      planId = ((await plan.json()) as { data: { id: string } }).data.id;
      const assign = await page.request.post(`/api/v1/admin/tenants/${orgB}/assinatura`, { data: { plano_id: planId } });
      expect(assign.ok(), await assign.text()).toBe(true);

      const ctxB = await browser.newContext({ baseURL: APP });
      ctxB.on("page", esperarARevelacaoNasCargas);
      contexts.push(ctxB);
      const pB = await ctxB.newPage();
      pB.setDefaultTimeout(30_000);
      await entrar(pB, adminB.email);
      await pB.goto("/app/settings/billing");
      await pB.getByRole("button", { name: "Subscribe", exact: true }).click();
      await pB.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
      await pB.locator("#cardNumber").fill("4000000000000341");
      await pB.locator("#cardExpiry").fill("12 / 34");
      await pB.locator("#cardCvc").fill("123");
      await pB.locator("#billingName").fill("Assinante de Teste");
      await pB.locator("#billingCountry").selectOption("BR");
      const save = pB.getByRole("checkbox", { name: /Salve minhas informações|Save my info/i });
      if (await save.isChecked().catch(() => false)) await save.uncheck();
      await pB.getByTestId("hosted-payment-submit-button").click();
      await pB.waitForURL(/\/app\/settings\/billing\?voltou=1/, { timeout: 90_000 });
      await expect(pB.getByText(/1ª cobrança agendada/)).toBeVisible({ timeout: 60_000 });
      await pB.screenshot({ path: `${EVIDENCE}/stripe-real-teste-gratis.png`, fullPage: true });
      const row = await assinaturaDe(orgB);
      expect(row).toMatchObject({ estado: "trial", provedor: "stripe", modo: "teste" });
      customer = row.provedor_cliente_id;
      const subs = await stripe<{ data: Array<{ id: string; status: string }> }>("GET", `/subscriptions?customer=${customer}&status=all`);
      expect(subs.data.map((s) => s.status)).toEqual(["trialing"]);
      const signature = subs.data[0]!.id;

      await stripe("POST", `/subscriptions/${signature}`, { trial_end: "now" });
      await drenarAte(request, "em atraso pela Stripe real", async () => {
        const a = await assinaturaDe(orgB);
        return a.estado === "em_atraso" && a.ultimo_aviso === "venceu";
      }, 240_000);
      await pB.goto("/app/ai/inbox");
      const notice = pB.getByTestId("inbox-item").filter({ hasText: "Não identificamos o pagamento" });
      await expect(notice.getByRole("link", { name: "Pay now" })).toHaveAttribute("href", /^https:\/\/invoice\.stripe\.com\//);

      const sub = await stripe<{ latest_invoice: string }>("GET", `/subscriptions/${signature}`);
      const card = await stripe<{ id: string }>("POST", "/payment_methods/pm_card_visa/attach", { customer: customer ?? "" });
      await stripe("POST", `/invoices/${sub.latest_invoice}/pay`, { payment_method: card.id });
      await drenarAte(request, "ativa pela Stripe real", async () => (await assinaturaDe(orgB)).estado === "ativa", 240_000);
      const venc = await db.from("cobranca_assinaturas").select("proximo_vencimento").eq("organization_id", orgB).single();
      const days = (new Date(String(venc.data?.proximo_vencimento)).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(27);
      expect(days).toBeLessThan(32);
      await pB.goto("/app/settings/billing");
      await expect(pB.getByText("Up to date", { exact: true })).toBeVisible();
      await pB.screenshot({ path: `${EVIDENCE}/stripe-real-em-dia.png`, fullPage: true });

      await pB.getByRole("button", { name: "Manage payment" }).click();
      await pB.waitForURL(/billing\.stripe\.com/, { timeout: 60_000 });
      await pB.goto("/app/settings/billing");
      await pB.getByRole("button", { name: "Cancel subscription" }).click();
      await pB.getByRole("button", { name: "Confirm cancellation" }).click();
      await expect(pB.getByText(/Você mantém o acesso até \d{2}\/\d{2}/)).toBeVisible();
      expect((await stripe<{ cancel_at_period_end: boolean }>("GET", `/subscriptions/${signature}`)).cancel_at_period_end).toBe(true);
      await drenarAte(request, "cancela no fim", async () => (await assinaturaDe(orgB)).cancela_no_fim, 240_000);
      expect((await estadoDaOrg(orgB)).status).toBe("active");
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      try {
        await restaurarChaves(photo);
      } catch (e) {
        test.info().annotations.push({ type: "cleanup", description: `chaves não restauradas: ${e instanceof Error ? e.message : String(e)}` });
      }
      for (const [o, f] of [
        ["cliente", async () => {
          if (customer) return stripe("DELETE", `/customers/${customer}`);
          if (!emailB) return null;
          const achados = await stripe<{ data: Array<{ id: string }> }>("GET", `/customers?email=${encodeURIComponent(emailB)}&limit=10`);
          for (const c of achados.data) await stripe("DELETE", `/customers/${c.id}`);
          return null;
        }],
        ["endpoint", () => (endpointId ? stripe("DELETE", `/webhook_endpoints/${endpointId}`) : null)],
      ] as const) {
        try {
          await f();
        } catch (e) {
          test.info().annotations.push({ type: "cleanup", description: `${o} na Stripe não apagado: ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      try {
        await Promise.allSettled(contexts.map((c) => c.close()));
        const signatures = await db.from("cobranca_assinaturas").delete().in("organization_id", orgs);
        if (signatures.error) throw signatures.error;
        for (const org of orgs) {
          const r = await db.from("organizations").delete().eq("id", org);
          if (r.error) throw r.error;
        }
        if (planId) {
          const r = await db.from("cobranca_planos").delete().eq("id", planId);
          if (r.error) throw r.error;
        }
        const pa = await db.from("platform_admins").delete().in("user_id", people);
        if (pa.error) throw pa.error;
        for (const id of people) {
          const r = await db.auth.admin.deleteUser(id);
          if (r.error) throw r.error;
        }
      } catch (errorOfCleanup) {
        test.info().annotations.push({ type: "cleanup", description: "limpeza incompleta na Stripe de teste ou no banco" });
        if (!failure) throw errorOfCleanup;
      }
    }
  });
});
