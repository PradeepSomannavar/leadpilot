import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { esperarARevelacaoNasCargas, test, expect, type BrowserContext, type Page } from "./helpers/test";
import {
  assinaturaDe, criarPessoa, db, drenarAte, entrar, fotografarChaves, inserir, restaurarChaves, type FotoDasChaves,
} from "./helpers/cobranca";
import { portaDoDubleDaCobranca, subirProvedorDeCobranca, type ProvedorDeCobrancaFalso } from "./fixtures/provedor-de-cobranca";
import { gerarCpf } from "./fixtures/provedor-de-cobranca-asaas";

const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/cobranca-link-pelo-dono";
const KEY = ["$aact", "hmlg", `000${randomBytes(24).toString("hex")}`].join("_");
const PLAN = `Mensal Link E2E ${suffix}`;
const COMPANY = `Loja-Link-${suffix}`;
const CPF = gerarCpf();
const CPF_WITH_MASK = `${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}-${CPF.slice(9)}`;
const START = new Date().toISOString();

async function linkOfRow(org: string): Promise<{ checkout_url: string | null; link_de_pagamento: string | null }> {
  const r = await db.from("cobranca_assinaturas").select("checkout_url, link_de_pagamento").eq("organization_id", org).single();
  if (r.error) throw r.error;
  return r.data as { checkout_url: string | null; link_de_pagamento: string | null };
}

async function generateOfNew(page: Page, org: string): Promise<{ status: number; url: string | undefined }> {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(`/api/v1/admin/tenants/${org}/assinatura/checkout`)),
    page.getByRole("button", { name: "Generate payment link" }).click(),
  ]);
  const body = (await response.json()) as { data?: { url?: string } };
  return { status: response.status(), url: body.data?.url };
}

test("[P0] the owner generates the payment link via the tenant card (Asaas) and the company sees the same link", async ({ page, browser, request }) => {
  test.setTimeout(300_000);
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
    double = await subirProvedorDeCobranca({ porta: portaDoDubleDaCobranca() });
    const call = await db.from("platform_config").upsert(
      { chave: "MODULO_COBRANCA", valor: "ligado", eh_segredo: false, semeado_do_env: false },
      { onConflict: "chave" },
    );
    if (call.error) throw call.error;

    const owner = await criarPessoa("dono-link", suffix);
    people.push(owner.id);
    const orgOfOwner = await inserir("organizations", { slug: `cob-link-dono-${suffix}`, display_name: `Casa do dono ${suffix}`, legal_name: "Casa do dono", onboarded_at: new Date().toISOString() });
    orgs.push(orgOfOwner);
    const vincOwner = await db.from("user_organizations").insert({ organization_id: orgOfOwner, user_id: owner.id, role: "admin", accepted_at: new Date().toISOString() });
    if (vincOwner.error) throw vincOwner.error;
    const pa = await db.from("platform_admins").insert({ user_id: owner.id, granted_by: owner.id, scope: "full", mfa_required: false, reason: "E2E link pelo dono" });
    if (pa.error) throw pa.error;

    const adminB = await criarPessoa("admin-link", suffix);
    people.push(adminB.id);
    const provisional = await criarPessoa("provisorio-link", suffix);
    people.push(provisional.id);
    const orgB = await inserir("organizations", { slug: `cob-link-b-${suffix}`, display_name: COMPANY, legal_name: COMPANY, onboarded_at: new Date().toISOString() });
    orgs.push(orgB);
    const hoursBehind = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    const vincB = await db.from("user_organizations").insert([
      { organization_id: orgB, user_id: owner.id, role: "admin", accepted_at: hoursBehind(2), created_at: hoursBehind(2), provisional_until_handover: false },
      { organization_id: orgB, user_id: provisional.id, role: "admin", accepted_at: hoursBehind(1), created_at: hoursBehind(1), provisional_until_handover: true },
      { organization_id: orgB, user_id: adminB.id, role: "admin", accepted_at: hoursBehind(0), created_at: hoursBehind(0), provisional_until_handover: false },
    ]);
    if (vincB.error) throw vincB.error;
    await inserir("cobranca_planos", { nome: PLAN, preco_cents: 4990, intervalo: "mes", trial_dias: 7, updated_by: owner.id });

    await entrar(page, owner.email);
    await page.goto("/admin/cobranca");
    await page.getByRole("tab", { name: "Connection" }).click();
    await page.getByLabel("Provider").selectOption("asaas");
    await page.getByLabel("Asaas API key").fill(KEY);
    await page.getByRole("button", { name: "Test and connect" }).click();
    await expect(page.getByText("TEST MODE").first()).toBeVisible();
    expect((double.asaas.tokenDoWebhook() ?? "").length, "o webhook não nasceu pela API do dublê").toBeGreaterThanOrEqual(32);

    await page.goto(`/admin/tenants/${orgB}`);
    await page.locator("#plano-da-empresa").selectOption({ label: PLAN });
    await page.getByRole("button", { name: "Assign plan" }).click();
    await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
    expect((await assinaturaDe(orgB)).estado).toBe("trial");

    const documentLocal = page.getByLabel("Payer's tax ID (CPF or CNPJ)");
    const generate = page.getByRole("button", { name: "Generate payment link" });
    await expect(documentLocal, "sem CNPJ no cadastro, o campo nasce vazio").toHaveValue("");
    await expect(generate, "sem documento o Asaas recusaria: o botão nasce desligado").toBeDisabled();
    await documentLocal.fill(CPF.slice(0, 10) + String((Number(CPF.slice(10)) + 1) % 10));
    await expect(page.getByText("Check the tax ID (CPF or CNPJ): the digits don't match.")).toBeVisible();
    await expect(generate).toBeDisabled();
    expect(double.asaas.chamadas.filter((c) => c.metodo === "POST" && c.caminho === "/v3/customers"), "documento errado chegou ao provedor").toHaveLength(0);
    await documentLocal.fill(CPF_WITH_MASK);
    await generate.click();
    const fieldOfLink = page.getByLabel("Payment link", { exact: true });
    await expect(fieldOfLink).toHaveValue(/\/i\//);
    const link = await fieldOfLink.inputValue();
    await expect(page.getByRole("button", { name: "Copy payment link" })).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `${EVIDENCE}/card-link-gerado.png`, fullPage: true });

    const customer = double.asaas.clienteDaOrg(orgB) ?? "";
    expect(customer).toMatch(/^cus_/);
    const creation = double.asaas.chamadas.find((c) => c.metodo === "POST" && c.caminho === "/v3/customers")?.corpo;
    expect(creation?.cpfCnpj, "o CPF não chegou ao Asaas sem máscara").toBe(CPF);
    expect(creation?.externalReference).toBe(orgB);
    expect(creation?.email, "o cliente no Asaas não nasceu com o e-mail do admin da empresa (dono e provisório são mais antigos)").toBe(adminB.email);
    expect(link).toBe(`${double.base}/i/${double.asaas.cobrancasDe(customer)[0]?.id}`);
    expect(await assinaturaDe(orgB)).toMatchObject({ estado: "trial", provedor: "asaas", modo: "teste", provedor_cliente_id: customer });
    const rowB = await db.from("cobranca_assinaturas").select("*").eq("organization_id", orgB).single();
    if (rowB.error) throw rowB.error;
    expect(JSON.stringify(rowB.data), "o CPF foi gravado na assinatura").not.toContain(CPF);
    const readAudit = async () => {
      const r = await db.from("api_audit_log")
        .select("action, actor_user_id, acting_as_platform_admin, bypassed_rls, metadata").eq("organization_id", orgB);
      if (r.error) throw r.error;
      return r.data;
    };
    await expect.poll(async () => (await readAudit()).filter((a) => a.action === "cobranca.checkout_iniciado"), { message: "o audit não diz que foi o dono" })
      .toEqual([expect.objectContaining({ actor_user_id: owner.id, acting_as_platform_admin: true, bypassed_rls: true })]);
    expect(JSON.stringify(await readAudit()), "o CPF foi para o audit").not.toContain(CPF);

    expect(await generateOfNew(page, orgB)).toEqual({ status: 200, url: link });
    await expect(fieldOfLink).toHaveValue(link);
    await drenarAte(request, "o link chegou ao painel da empresa", async () => (await linkOfRow(orgB)).link_de_pagamento === link);
    expect((await linkOfRow(orgB)).checkout_url, "a releitura não limpou o checkout: o passo seguinte não mediria a fatura aberta").toBeNull();
    expect(await generateOfNew(page, orgB)).toEqual({ status: 200, url: link });
    expect(double.asaas.chamadas.filter((c) => c.metodo === "POST" && c.caminho === "/v3/customers")).toHaveLength(1);
    expect(double.asaas.chamadas.filter((c) => c.metodo === "POST" && c.caminho === "/v3/subscriptions")).toHaveLength(1);
    const audits = await db.from("api_audit_log").select("id", { count: "exact", head: true })
      .eq("organization_id", orgB).eq("action", "cobranca.checkout_iniciado");
    expect(audits.count, "link reaproveitado não é link novo: não audita de novo").toBe(1);

    const ctxB = await browser.newContext();
    ctxB.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxB);
    const pB = await ctxB.newPage();
    pB.setDefaultTimeout(20_000);
    await entrar(pB, adminB.email);
    await pB.goto("/app/settings/billing");
    await expect(pB.getByText(/1ª cobrança agendada/)).toBeVisible();
    await expect(pB.getByRole("link", { name: "Pay now" })).toHaveAttribute("href", link);
    await expect(pB.getByRole("button", { name: "Subscribe", exact: true })).toHaveCount(0);
    await pB.screenshot({ path: `${EVIDENCE}/empresa-ve-o-mesmo-link.png`, fullPage: true });
    const ofCompany = await pB.request.post("/api/v1/cobranca/assinatura/checkout", { data: {} });
    expect(ofCompany.status(), await ofCompany.text()).toBe(409);
    expect(((await ofCompany.json()) as { error: { code: string; details?: { link_de_pagamento?: string } } }).error)
      .toMatchObject({ code: "pagamento_em_andamento", details: { link_de_pagamento: link } });
    expect(double.asaas.chamadas.filter((c) => c.metodo === "POST" && c.caminho === "/v3/subscriptions")).toHaveLength(1);

    expect(double.asaas.clienteDaOrg(orgOfOwner)).toBeNull();
    const ofOwner = await db.from("cobranca_assinaturas").select("organization_id", { count: "exact", head: true }).eq("organization_id", orgOfOwner);
    if (ofOwner.error) throw ofOwner.error;
    expect(ofOwner.count).toBe(0);

    expect(double.falhas).toEqual([]);
    expect(double.asaas.chamadas.every((c) => c.chave === KEY), "alguma chamada saiu sem a chave no cabeçalho").toBe(true);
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
      const ids = double?.asaas.avisos.map((a) => a.eventoId) ?? [];
      if (ids.length) {
        const r = await db.from("webhook_events_log").delete().eq("provider", "asaas").in("external_id", ids);
        if (r.error) throw r.error;
      }
      const trace = await db.from("webhook_events_log").delete().eq("provider", "asaas").eq("valid_signature", false).gte("received_at", START);
      if (trace.error) throw trace.error;
      const signatures = await db.from("cobranca_assinaturas").delete().in("organization_id", orgs);
      if (signatures.error) throw signatures.error;
      for (const org of orgs) {
        const r = await db.from("organizations").delete().eq("id", org);
        if (r.error) throw r.error;
      }
      const plans = await db.from("cobranca_planos").delete().eq("nome", PLAN);
      if (plans.error) throw plans.error;
      const pas = await db.from("platform_admins").delete().in("user_id", people);
      if (pas.error) throw pas.error;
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
