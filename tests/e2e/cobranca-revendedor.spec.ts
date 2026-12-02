import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { esperarARevelacaoNasCargas, test, expect, type BrowserContext } from "./helpers/test";
import { extractAuthConfirmLink, seguirLinkDeAcesso, uniqueEmail, waitForEmail } from "./helpers/auth";
import {
  assinaturaDe, contarAuditoria, criarPessoa, db, diasAtras, drenarAte, entrar, estadoDaOrg, fotografarChaves,
  horasAtras, inserir, recuar, restaurarChaves, rodarCronDaCobranca, saidasDe, senha, type FotoDasChaves,
} from "./helpers/cobranca";
import { portaDoDubleDaCobranca, subirProvedorDeCobranca, type ProvedorDeCobrancaFalso } from "./fixtures/provedor-de-cobranca";

const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/cobranca-revendedor";
const KEY = `rk_test_${randomBytes(16).toString("hex")}`;
const ESSENTIAL = `Essencial E2E ${suffix}`;
const PROFESSIONAL = `Profissional E2E ${suffix}`;
const COMPANY = `Loja-Assinante-${suffix}`;
const START = new Date().toISOString();

test("[P0] first charge: connect, sign, delay, suspend and return alone when paying", async ({ page, browser, request }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(20_000);
  mkdirSync(EVIDENCE, { recursive: true });
  const people: string[] = [];
  const orgs: string[] = [];
  const contexts: BrowserContext[] = [];
  let double: ProvedorDeCobrancaFalso | null = null;
  let failureOfScenario: unknown;
  const photo: FotoDasChaves = await fotografarChaves();

  try {
    expect(portaDoDubleDaCobranca(), "o servidor sob teste não nasceu apontado para o dublê").toBe(3995);
    const padrao = await db.from("cobranca_planos").select("id", { count: "exact", head: true }).eq("padrao_no_cadastro", true).is("arquivado_em", null);
    expect(padrao.count, "já existe plano do cadastro: outra spec vazou estado").toBe(0);
    double = await subirProvedorDeCobranca({ porta: portaDoDubleDaCobranca() });
    const clears = await db.from("platform_config").delete().eq("chave", "MODULO_COBRANCA");
    if (clears.error) throw clears.error;

    const owner = await criarPessoa("dono", suffix);
    people.push(owner.id);
    const orgOfOwner = await inserir("organizations", { slug: `cob-dono-${suffix}`, display_name: `Casa do dono ${suffix}`, legal_name: "Casa do dono", onboarded_at: new Date().toISOString() });
    orgs.push(orgOfOwner);
    const vinc = await db.from("user_organizations").insert({ organization_id: orgOfOwner, user_id: owner.id, role: "admin", accepted_at: new Date().toISOString() });
    if (vinc.error) throw vinc.error;
    const pa = await db.from("platform_admins").insert({ user_id: owner.id, granted_by: owner.id, scope: "full", mfa_required: false, reason: "E2E cobrança P0" });
    if (pa.error) throw pa.error;

    await entrar(page, owner.email);
    await page.goto("/admin/sistema");
    const switchValue = page.getByRole("switch", { name: "Billing your customers" });
    await expect(switchValue).toHaveAttribute("aria-checked", "false");
    const rescue = page.waitForResponse(r => new URL(r.url()).pathname === "/admin/sistema" && r.request().method() === "POST");
    await switchValue.click();
    await expect(switchValue).toHaveAttribute("aria-checked", "true");
    const responseOfRescue = await rescue;
    expect(responseOfRescue.status()).toBe(200);
    await expect(switchValue).toBeEnabled();
    await expect.poll(async () => {
      const recorded = await db.from("platform_config").select("valor").eq("chave", "MODULO_COBRANCA").maybeSingle();
      expect(recorded.error).toBeNull();
      return recorded.data?.valor;
    }).toBe("ligado");
    await expect(page.getByText(/Empresas que já existem ficam isentas/)).toBeVisible();
    await page.screenshot({ path: `${EVIDENCE}/sistema-cobranca-ligada.png`, fullPage: true });
    await page.goto("/admin/dashboard");
    await page.getByRole("link", { name: "Billing" }).first().click();
    await page.waitForURL("**/admin/cobranca");
    await expect(page.locator('[data-passo="chave"]')).toHaveAttribute("data-feito", "false");

    await page.getByRole("tab", { name: "Connection" }).click();
    await page.getByLabel("Provider").selectOption("stripe");
    await page.getByLabel("Secret key").fill(KEY);
    await page.getByRole("button", { name: "Test and connect" }).click();
    await expect(page.getByText("TEST MODE").first()).toBeVisible();
    await expect(page.getByText(`…${KEY.slice(-4)}`).first()).toBeVisible();
    expect(await page.content()).not.toContain(KEY);
    expect(double.urlDoWebhook()).toBe(`${process.env.NEXT_PUBLIC_APP_URL}/api/v1/webhooks/cobranca/stripe`);
    const saved = await db.from("platform_config").select("*").eq("chave", "STRIPE_SECRET_KEY").single();
    if (saved.error) throw saved.error;
    expect(saved.data).toMatchObject({ eh_segredo: true, last4: KEY.slice(-4), valor: null });
    expect(JSON.stringify(saved.data)).not.toContain(KEY);
    const auditConnection = await db.from("api_audit_log").select("metadata").eq("action", "cobranca.provedor_conectado").order("created_at", { ascending: false }).limit(1).single();
    expect(JSON.stringify(auditConnection.data?.metadata ?? null)).not.toContain(KEY);
    await page.screenshot({ path: `${EVIDENCE}/conexao-modo-de-teste.png`, fullPage: true });

    await page.getByRole("tab", { name: "Dunning schedule" }).click();
    await page.getByLabel("Grace days").fill("5");
    await page.getByRole("button", { name: "Save dunning schedule" }).click();
    await expect.poll(async () => (await db.from("platform_config").select("valor").eq("chave", "COBRANCA_TOLERANCIA_DIAS").maybeSingle()).data?.valor).toBe("5");

    await page.getByRole("tab", { name: "Plans" }).click();
    for (const [name, price] of [[ESSENTIAL, "49,90"], [PROFESSIONAL, "99,90"]] as const) {
      await page.getByLabel("Plan name").fill(name);
      await page.getByLabel("Preço (BRL)").fill(price);
      await page.getByLabel("Free trial days").fill("7");
      await page.getByRole("button", { name: "Save plan" }).click();
      await expect(page.getByText(name)).toBeVisible();
    }
    await page.locator("li, tr").filter({ hasText: ESSENTIAL }).getByRole("button", { name: "Use at sign-up" }).click();
    await expect.poll(async () => (await db.from("cobranca_planos").select("padrao_no_cadastro").eq("nome", ESSENTIAL).single()).data?.padrao_no_cadastro).toBe(true);
    const plans = await db.from("cobranca_planos").select("id, nome").in("nome", [ESSENTIAL, PROFESSIONAL]);
    if (plans.error) throw plans.error;
    const idEssential = plans.data.find((p) => p.nome === ESSENTIAL)!.id as string;
    const idProfessional = plans.data.find((p) => p.nome === PROFESSIONAL)!.id as string;

    const ctxB = await browser.newContext();
    ctxB.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxB);
    const pB = await ctxB.newPage();
    pB.setDefaultTimeout(20_000);
    const emailB = uniqueEmail("cobranca");
    await pB.goto("/login");
    await pB.getByRole("link", { name: "Create account" }).click();
    await pB.getByLabel("Company name").fill(COMPANY);
    await pB.getByLabel("Email").fill(emailB);
    await pB.getByLabel("Password", { exact: true }).fill(senha);
    await pB.getByLabel("Confirm password").fill(senha);
    await pB.getByRole("button", { name: "Create account" }).click();
    await expect(pB.getByText("Confirm your email")).toBeVisible();
    const confirmation = extractAuthConfirmLink(await waitForEmail(emailB, "Confirm your email"), test.info().project.use.baseURL!);
    await seguirLinkDeAcesso(pB, confirmation);
    await pB.waitForURL(/\/onboarding\//);
    const newValue = await db.from("organizations").select("id, created_by").or(`display_name.eq.${COMPANY},legal_name.eq.${COMPANY}`).single();
    if (newValue.error) throw newValue.error;
    const orgB = newValue.data.id as string;
    orgs.push(orgB);
    if (newValue.data.created_by) people.push(newValue.data.created_by as string);
    expect(await assinaturaDe(orgB)).toMatchObject({ estado: "trial", plano_id: idEssential, provedor: null });
    const jump = await db.from("organizations").update({ onboarded_at: new Date().toISOString() }).eq("id", orgB);
    if (jump.error) throw jump.error;
    const channel = await inserir("channel_sessions", { organization_id: orgB, waha_session_name: `cob-${randomUUID()}`, display_name: "Canal B", status: "STOPPED", webhook_secret_encrypted: "\\x00" });
    const contact = await inserir("contacts", { organization_id: orgB, name: `Cliente B ${suffix}`, display_name: `Cliente B ${suffix}` });
    const conversation = await inserir("conversations", { organization_id: orgB, contact_id: contact, channel_session_id: channel, status: "open" });

    await pB.goto("/app");
    const range = pB.getByRole("status").filter({ hasText: /Seu teste grátis termina em [67] dias\./ });
    await expect(range).toBeVisible();
    await range.getByRole("link", { name: "View the plan" }).click();
    await pB.waitForURL("**/app/settings/billing");
    await pB.getByRole("button", { name: "Subscribe", exact: true }).click();
    await pB.waitForURL((url) => url.origin === double!.base && url.pathname.startsWith("/checkout/"));
    await expect(pB.getByRole("heading", { name: "Checkout de teste" })).toBeVisible();
    await expect(pB.getByText(ESSENTIAL)).toBeVisible();
    await pB.screenshot({ path: `${EVIDENCE}/checkout-do-duble.png`, fullPage: true });
    await pB.getByRole("button", { name: "Pagar com cartão de teste" }).click();
    await pB.waitForURL(/\/app\/settings\/billing\?voltou=1/);
    await expect(pB.getByText(/1ª cobrança agendada/)).toBeVisible({ timeout: 60_000 });
    await pB.screenshot({ path: `${EVIDENCE}/billing-cobranca-agendada.png`, fullPage: true });
    const customer = double.clienteDaOrg(orgB);
    expect(customer).toMatch(/^cus_/);
    await expect.poll(async () => assinaturaDe(orgB)).toMatchObject({ estado: "trial", provedor: "stripe", modo: "teste", provedor_cliente_id: customer, checkout_url: null });
    await page.goto("/admin/cobranca");
    await expect(page.locator('[data-passo="compra"]')).toHaveAttribute("data-feito", "true");

    const ids = double.avisos.map((a) => a.eventoId);
    expect(double.avisos.every((a) => a.status === 200), JSON.stringify(double.avisos)).toBe(true);
    const rows = await db.from("webhook_events_log").select("organization_id, headers, raw_body, status, signature_header").eq("provider", "stripe").in("external_id", ids);
    if (rows.error) throw rows.error;
    expect(rows.data).toHaveLength(ids.length);
    for (const l of rows.data) {
      expect(l.organization_id).toBeNull();
      expect(l.headers).toBeNull();
      expect(Object.keys(JSON.parse(l.raw_body as string)).sort()).toEqual(["id", "type"]);
      expect(l.status).toBe("processed");
      expect(l.signature_header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    }
    expect(await double.enviarAvisoForjado(customer!), "aviso com assinatura errada foi aceito").toBe(401);

    await double.cobrarAgora(customer!);
    await drenarAte(request, "assinatura ativa", async () => (await assinaturaDe(orgB)).estado === "ativa");
    await pB.goto("/app/settings/billing");
    await expect(pB.getByText("Up to date", { exact: true })).toBeVisible();
    await pB.screenshot({ path: `${EVIDENCE}/billing-em-dia.png`, fullPage: true });
    await page.goto("/admin/cobranca");
    for (const step of ["chave", "plano", "aviso", "compra"]) {
      await expect(page.locator(`[data-passo="${step}"]`)).toHaveAttribute("data-feito", "true");
    }
    await expect(page.locator('[data-passo="email"]')).toHaveAttribute("data-feito", "false");
    await expect(page.locator('[data-passo="publicar"]')).toHaveAttribute("data-feito", "false");
    await expect(page.getByRole("alert").filter({ hasText: "não conseguem pagar" })).toBeVisible();
    await expect(page.getByText(/\d+ avisos? de pagamento recusados? nas últimas 24 h/)).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `${EVIDENCE}/visao-geral-checklist.png`, fullPage: true });

    await pB.getByRole("button", { name: "Change plan" }).click();
    await pB.getByLabel("New plan").selectOption(idProfessional);
    await pB.getByRole("button", { name: "Confirm change" }).click();
    await pB.waitForURL((url) => url.origin === double!.base && url.pathname.startsWith("/checkout/"));
    await expect(pB.getByRole("heading", { name: "Checkout de teste" })).toBeVisible();
    await expect(pB.getByText("(pagamento único)")).toBeVisible();
    expect(await assinaturaDe(orgB)).toMatchObject({ plano_id: idEssential, plano_agendado_id: null });
    expect(double.assinaturaPrincipal(customer!)?.unit_amount).toBe(4990);
    await pB.getByRole("button", { name: "Pagar com cartão de teste" }).click();
    await pB.waitForURL(/\/app\/settings\/billing\?voltou=1/);
    await expect(pB.getByText("Payment confirmed. Thank you!")).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => assinaturaDe(orgB)).toMatchObject({ plano_id: idProfessional, plano_agendado_id: null });
    await expect.poll(() => double!.assinaturaPrincipal(customer!)?.unit_amount).toBe(9990);
    await pB.screenshot({ path: `${EVIDENCE}/billing-upgrade-proporcional-pago.png`, fullPage: true });

    await pB.getByRole("button", { name: "Change plan" }).click();
    await pB.getByLabel("New plan").selectOption(idEssential);
    await pB.getByRole("button", { name: "Confirm change" }).click();
    await expect(pB.getByText(/O novo plano vale a partir de \d{2}\/\d{2}/)).toBeVisible();
    expect(await assinaturaDe(orgB)).toMatchObject({ plano_id: idProfessional, plano_agendado_id: idEssential });
    expect(double.assinaturaPrincipal(customer!)).toMatchObject({ unit_amount: 4990, proration_behavior: "none" });
    await pB.screenshot({ path: `${EVIDENCE}/billing-downgrade-agendado.png`, fullPage: true });

    const linkOfInvoice = await double.atrasar(customer!);
    await drenarAte(request, "em atraso com aviso", async () => {
      const a = await assinaturaDe(orgB);
      return a.estado === "em_atraso" && a.ultimo_aviso === "venceu";
    });
    await pB.goto("/app/ai/inbox");
    const won = pB.getByTestId("inbox-item").filter({ hasText: "Não identificamos o pagamento" });
    await expect(won).toHaveCount(1);
    await expect(won.getByRole("link", { name: "Pay now" })).toHaveAttribute("href", linkOfInvoice);
    await pB.screenshot({ path: `${EVIDENCE}/central-aviso-venceu.png`, fullPage: true });
    await pB.goto("/app");
    await expect(pB.getByRole("link", { name: "Pay now" }).first()).toHaveAttribute("href", linkOfInvoice);
    await pB.screenshot({ path: `${EVIDENCE}/faixa-em-atraso.png`, fullPage: true });

    await recuar(orgB, { vencida_desde: diasAtras(4) });
    await rodarCronDaCobranca(request);
    expect((await assinaturaDe(orgB)).ultimo_aviso).toBe("suspende_em_breve");
    expect((await estadoDaOrg(orgB)).status).toBe("active");
    await pB.goto("/app/ai/inbox");
    await expect(pB.getByTestId("inbox-item").filter({ hasText: "será suspensa em" })).toHaveCount(1);
    await pB.screenshot({ path: `${EVIDENCE}/central-aviso-final.png`, fullPage: true });

    await recuar(orgB, { vencida_desde: diasAtras(6), ultimo_aviso_em: horasAtras(49) });
    await rodarCronDaCobranca(request);
    expect(await estadoDaOrg(orgB)).toEqual({ status: "suspended", suspended_kind: "cobranca" });
    expect(await contarAuditoria("cobranca.org_suspensa", orgB)).toBeGreaterThanOrEqual(1);
    const brand = await db.rpc("fn_mark_conversation_message", { p_conv: conversation, p_direction: "inbound", p_preview: "Oi, tem alguém aí?", p_at: new Date().toISOString() });
    if (brand.error) throw brand.error;

    await pB.goto("/app");
    await pB.waitForURL("**/account-suspended");
    const pay = pB.getByRole("link", { name: "Pay now" });
    await expect(pay).toHaveAttribute("href", linkOfInvoice);
    await pB.screenshot({ path: `${EVIDENCE}/hub-pagar-agora.png`, fullPage: true });
    await pB.getByRole("button", { name: "I've paid" }).click();
    await expect(pB.getByText(/Ainda não identificamos o pagamento/)).toBeVisible({ timeout: 30_000 });
    expect((await estadoDaOrg(orgB)).status).toBe("suspended");
    const hrefOfInvoice = (await pay.getAttribute("href")) ?? "";
    await pB.goto(hrefOfInvoice);
    await pB.getByRole("button", { name: "Pagar fatura" }).click();
    await expect(pB.getByText("Fatura paga")).toBeVisible();
    await drenarAte(request, "reativada sozinha", async () => (await estadoDaOrg(orgB)).status === "active");
    expect(await assinaturaDe(orgB)).toMatchObject({ estado: "ativa", ultimo_aviso: null, plano_id: idEssential, plano_agendado_id: null });
    expect(await saidasDe(orgB)).toEqual({ llm: 0, outbound: 0 });
    const review = await db.from("agent_inbox_items").select("id").eq("organization_id", orgB).eq("kind", "org_reativada");
    if (review.error) throw review.error;
    expect(review.data).toHaveLength(1);
    expect(await contarAuditoria("cobranca.org_reativada", orgB)).toBeGreaterThanOrEqual(1);
    await pB.goto("/app/inbox");
    await expect(pB).toHaveURL(/\/app\/inbox/);
    await pB.screenshot({ path: `${EVIDENCE}/reativada-sem-rajada.png`, fullPage: true });

    expect(double.falhas).toEqual([]);
    expect(double.chamadas.every((c) => c.autorizacao === `Bearer ${KEY}`)).toBe(true);
    expect(double.chamadas.filter((c) => c.metodo === "POST").every((c) => (c.idempotencia ?? "") !== "")).toBe(true);
  } catch (error) {
    failureOfScenario = error;
    throw error;
  } finally {
    const errorsOfCleanup: unknown[] = [];
    try {
      await restaurarChaves(photo);
    } catch (e) {
      errorsOfCleanup.push(e);
    }
    try {
      await double?.fechar();
    } catch (e) {
      errorsOfCleanup.push(e);
    }
    try {
      const fechamentos = await Promise.allSettled(contexts.map((c) => c.close()));
      const failures = fechamentos.filter((r) => r.status === "rejected");
      if (failures.length) throw new AggregateError(failures.map((r) => r.reason), "falha ao fechar contextos");
      const ids = double?.avisos.map((a) => a.eventoId) ?? [];
      if (ids.length) {
        const r = await db.from("webhook_events_log").delete().eq("provider", "stripe").in("external_id", ids);
        if (r.error) throw r.error;
      }
      const trace = await db.from("webhook_events_log").delete().eq("provider", "stripe").eq("valid_signature", false).gte("received_at", START);
      if (trace.error) throw trace.error;
      const signatures = await db.from("cobranca_assinaturas").delete().in("organization_id", orgs);
      if (signatures.error) throw signatures.error;
      for (const org of orgs) {
        const r = await db.from("organizations").delete().eq("id", org);
        if (r.error) throw r.error;
      }
      const plans = await db.from("cobranca_planos").delete().in("nome", [ESSENTIAL, PROFESSIONAL]);
      if (plans.error) throw plans.error;
      const pa = await db.from("platform_admins").delete().in("user_id", people);
      if (pa.error) throw pa.error;
      for (const id of people) {
        const r = await db.auth.admin.deleteUser(id);
        if (r.error) throw r.error;
      }
    } catch (e) {
      errorsOfCleanup.push(e);
    }
    if (errorsOfCleanup.length) {
      const reasons = errorsOfCleanup.map((e) => (e instanceof Error ? e.message : String(e))).join(" | ");
      test.info().annotations.push({ type: "cleanup", description: `limpeza incompleta: orgs ${orgs.join(",")} — ${reasons}` });
      if (!failureOfScenario) throw errorsOfCleanup[0];
    }
  }
});
