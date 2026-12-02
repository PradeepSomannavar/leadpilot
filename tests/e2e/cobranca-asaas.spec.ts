import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { esperarARevelacaoNasCargas, test, expect, type BrowserContext } from "./helpers/test";
import {
  assinaturaDe, criarPessoa, db, drenarAte, entrar, fotografarChaves, inserir, restaurarChaves, type FotoDasChaves,
} from "./helpers/cobranca";
import { portaDoDubleDaCobranca, subirProvedorDeCobranca, type ProvedorDeCobrancaFalso } from "./fixtures/provedor-de-cobranca";
import { gerarCnpj, hojeEmSaoPaulo } from "./fixtures/provedor-de-cobranca-asaas";

const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/cobranca-asaas";
const KEY = ["$aact", "hmlg", `000${randomBytes(24).toString("hex")}`].join("_");
const PLAN = `Mensal Pix E2E ${suffix}`;
const COMPANY = `Loja-Asaas-${suffix}`;
const CNPJ = gerarCnpj();
const CNPJ_WITH_MASK = `${CNPJ.slice(0, 2)}.${CNPJ.slice(2, 5)}.${CNPJ.slice(5, 8)}/${CNPJ.slice(8, 12)}-${CNPJ.slice(12)}`;
const START = new Date().toISOString();
const dayEMonth = (civil: string) => `${civil.slice(8, 10)}/${civil.slice(5, 7)}`;
const endOfDayInArePaulo = (civil: string) => new Date(`${civil}T23:59:59-03:00`).toISOString();

async function rereadIn(org: string): Promise<string | null> {
  const r = await db.from("cobranca_assinaturas").select("relida_em").eq("organization_id", org).single();
  if (r.error) throw r.error;
  return (r.data as { relida_em: string | null }).relida_em;
}

test("[P0] Asaas: connect, sign with CPF/CNPJ, pay with Pix and cancel while maintaining the paid period", async ({ page, browser, request }) => {
  test.setTimeout(360_000);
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

    const owner = await criarPessoa("dono-asaas", suffix);
    people.push(owner.id);
    const orgOfOwner = await inserir("organizations", { slug: `cob-asaas-dono-${suffix}`, display_name: `Casa do dono ${suffix}`, legal_name: "Casa do dono", onboarded_at: new Date().toISOString() });
    orgs.push(orgOfOwner);
    const vincOwner = await db.from("user_organizations").insert({ organization_id: orgOfOwner, user_id: owner.id, role: "admin", accepted_at: new Date().toISOString() });
    if (vincOwner.error) throw vincOwner.error;
    const pa = await db.from("platform_admins").insert({ user_id: owner.id, granted_by: owner.id, scope: "full", mfa_required: false, reason: "E2E cobrança Asaas" });
    if (pa.error) throw pa.error;

    const adminB = await criarPessoa("admin-asaas", suffix);
    people.push(adminB.id);
    const orgB = await inserir("organizations", { slug: `cob-asaas-b-${suffix}`, display_name: COMPANY, legal_name: COMPANY, cnpj: CNPJ_WITH_MASK, onboarded_at: new Date().toISOString() });
    orgs.push(orgB);
    const vincB = await db.from("user_organizations").insert({ organization_id: orgB, user_id: adminB.id, role: "admin", accepted_at: new Date().toISOString() });
    if (vincB.error) throw vincB.error;
    const plan = await inserir("cobranca_planos", { nome: PLAN, preco_cents: 4990, intervalo: "mes", trial_dias: 7, updated_by: owner.id });
    const trialUntil = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const sign = await db.from("cobranca_assinaturas").insert({ organization_id: orgB, plano_id: plan, estado: "trial", trial_ate: trialUntil });
    if (sign.error) throw sign.error;

    await entrar(page, owner.email);
    await page.goto("/admin/cobranca");
    await page.getByRole("tab", { name: "Connection" }).click();
    await expect(page.getByText(/paga por Pix, boleto ou cartão/)).toBeVisible();
    await page.getByLabel("Provider").selectOption("asaas");
    await page.getByLabel("Asaas API key").fill(KEY);
    await page.getByRole("button", { name: "Test and connect" }).click();
    await expect(page.getByText("TEST MODE").first()).toBeVisible();
    await expect(page.getByText(`…${KEY.slice(-4)}`).first()).toBeVisible();
    const token = double.asaas.tokenDoWebhook() ?? "";
    expect(token.length, "o webhook não nasceu pela API do dublê").toBeGreaterThanOrEqual(32);
    expect(double.asaas.urlDoWebhook()).toMatch(
      new RegExp(`^${`${process.env.NEXT_PUBLIC_APP_URL}/api/v1/webhooks/cobranca/asaas`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\?conexao=[0-9a-f]{8}$`),
    );
    const html = await page.content();
    expect(html.includes(KEY), "a chave apareceu na tela").toBe(false);
    expect(html.includes(token), "no modo automático o token do webhook nunca aparece na tela").toBe(false);
    const saved = await db.from("platform_config").select("chave, eh_segredo, last4, valor").in("chave", ["ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN", "COBRANCA_PROVEDOR"]);
    if (saved.error) throw saved.error;
    expect(saved.data.find((g) => g.chave === "ASAAS_API_KEY")).toMatchObject({ eh_segredo: true, last4: KEY.slice(-4), valor: null });
    expect(saved.data.find((g) => g.chave === "ASAAS_WEBHOOK_TOKEN")).toMatchObject({ eh_segredo: true, valor: null });
    expect(saved.data.find((g) => g.chave === "COBRANCA_PROVEDOR")?.valor).toBe("asaas");
    expect(JSON.stringify(saved.data).includes(KEY), "a chave ficou em claro no banco").toBe(false);
    await page.screenshot({ path: `${EVIDENCE}/conexao-asaas-modo-de-teste.png`, fullPage: true });

    const ctxB = await browser.newContext();
    ctxB.on("page", esperarARevelacaoNasCargas);
    contexts.push(ctxB);
    const pB = await ctxB.newPage();
    pB.setDefaultTimeout(20_000);
    await entrar(pB, adminB.email);
    await pB.goto("/app/settings/billing");
    const documentLocal = pB.getByLabel("Payer's tax ID (CPF or CNPJ)");
    expect((await documentLocal.inputValue()).replace(/\D/g, ""), "não veio preenchido com o CNPJ do cadastro").toBe(CNPJ);
    await documentLocal.fill(CNPJ.slice(0, 13) + String((Number(CNPJ.slice(13)) + 1) % 10));
    await expect(pB.getByText("Check the tax ID (CPF or CNPJ): the digits don't match.")).toBeVisible();
    await expect(pB.getByRole("button", { name: "Subscribe", exact: true })).toBeDisabled();
    expect(double.asaas.clienteDaOrg(orgB), "documento errado chegou ao provedor").toBeNull();
    await pB.screenshot({ path: `${EVIDENCE}/checkout-asaas-documento.png`, fullPage: true });
    await documentLocal.fill(CNPJ_WITH_MASK);
    await pB.getByRole("button", { name: "Subscribe", exact: true }).click();
    const openInvoice = pB.getByRole("link", { name: "Open the invoice" });
    await expect(openInvoice).toBeVisible();
    await expect(pB, "o Assinar do Asaas tirou o cliente do sistema").toHaveURL(/\/app\/settings\/billing/);
    await expect(pB.getByText(/volte aqui e clique em Já paguei/)).toBeVisible();
    const [invoice] = await Promise.all([ctxB.waitForEvent("page"), openInvoice.click()]);
    await invoice.waitForURL((url) => url.origin === double?.base && url.pathname.startsWith("/i/"));
    await expect(invoice.getByRole("heading", { name: "Fatura de teste do Asaas" })).toBeVisible();
    await invoice.screenshot({ path: `${EVIDENCE}/fatura-do-asaas.png`, fullPage: true });
    const customer = double.asaas.clienteDaOrg(orgB) ?? "";
    expect(customer).toMatch(/^cus_/);
    const sent = double.asaas.chamadas.find((c) => c.metodo === "POST" && c.caminho === "/v3/customers")?.corpo?.cpfCnpj;
    expect(sent, "o CNPJ não chegou ao Asaas sem máscara").toBe(CNPJ);
    const first = double.asaas.cobrancasDe(customer)[0];
    expect(first?.dueDate, "o 1º vencimento não é o fim do teste grátis em São Paulo").toBe(hojeEmSaoPaulo(new Date(trialUntil)));
    const rowB = await db.from("cobranca_assinaturas").select("*").eq("organization_id", orgB).single();
    if (rowB.error) throw rowB.error;
    expect(JSON.stringify(rowB.data), "o CPF/CNPJ foi gravado na assinatura").not.toContain(CNPJ);
    const audit = await db.from("api_audit_log").select("metadata").eq("organization_id", orgB);
    if (audit.error) throw audit.error;
    expect(JSON.stringify(audit.data), "o CPF/CNPJ foi para o audit").not.toContain(CNPJ);

    await pB.getByRole("button", { name: "I've paid" }).click();
    await expect(pB.getByText(/1ª cobrança agendada/)).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => assinaturaDe(orgB)).toMatchObject({
      estado: "trial", provedor: "asaas", modo: "teste", provedor_cliente_id: customer, provedor_assinatura_id: expect.stringMatching(/^sub_/),
    });
    await pB.screenshot({ path: `${EVIDENCE}/billing-asaas-aguardando.png`, fullPage: true });

    const rereadBefore = await rereadIn(orgB);
    expect(await double.asaas.enviarAvisoMentiroso(customer), "o aviso com o token certo foi recusado").toBe(200);
    await drenarAte(request, "o aviso mentiroso acordou uma releitura", async () => (await rereadIn(orgB)) !== rereadBefore);
    expect(await assinaturaDe(orgB), "um corpo que jura 'pago' mudou o estado sem o provedor confirmar").toMatchObject({ estado: "trial" });

    expect(invoice.url(), "a aba da fatura não é a da 1ª cobrança").toContain(`/i/${first?.id}`);
    await invoice.getByRole("button", { name: "Pagar com Pix de teste" }).click();
    await expect(invoice.getByText("Pagamento confirmado")).toBeVisible();
    await drenarAte(request, "assinatura ativa pelo Pix", async () => (await assinaturaDe(orgB)).estado === "ativa");
    const ids = double.asaas.avisos.map((a) => a.eventoId);
    expect(double.asaas.avisos.every((a) => a.status === 200), JSON.stringify(double.asaas.avisos)).toBe(true);
    const rows = await db.from("webhook_events_log").select("organization_id, headers, raw_body, status, signature_header").eq("provider", "asaas").in("external_id", ids);
    if (rows.error) throw rows.error;
    expect(rows.data).toHaveLength(ids.length);
    for (const l of rows.data) {
      expect(l.organization_id).toBeNull();
      expect(l.headers).toBeNull();
      expect(l.signature_header).toBeNull();
      expect(Object.keys(JSON.parse(l.raw_body as string)).sort()).toEqual(["id", "type"]);
      expect(JSON.stringify(l).includes(token), "o token do webhook entrou no arquivo de avisos").toBe(false);
    }
    expect(rows.data.some((l) => l.status === "processed"), "nenhum aviso do Asaas acordou a leitura").toBe(true);
    expect(rows.data.filter((l) => l.status === "error"), "aviso válido do Asaas sem empresa (o cliente foi gravado tarde demais)").toEqual([]);
    expect(await double.asaas.enviarAvisoForjado(customer), "aviso com token errado foi aceito").toBe(401);
    await pB.goto("/app/settings/billing");
    await expect(pB.getByText("Up to date", { exact: true })).toBeVisible();
    await pB.screenshot({ path: `${EVIDENCE}/billing-asaas-em-dia.png`, fullPage: true });

    const endOfPaid = double.asaas.cobrancasDe(customer).find((c) => c.status === "PENDING")?.dueDate ?? "";
    expect(endOfPaid, "o dublê não gerou a cobrança do mês seguinte").not.toBe("");
    await pB.getByRole("button", { name: "Cancel subscription" }).click();
    await pB.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(pB.getByText(`Você mantém o acesso até ${dayEMonth(endOfPaid)}.`)).toBeVisible({ timeout: 30_000 });
    await drenarAte(request, "cancelada, com o período pago", async () => (await assinaturaDe(orgB)).estado === "cancelada");
    const row = await db.from("cobranca_assinaturas").select("proximo_vencimento").eq("organization_id", orgB).single();
    if (row.error) throw row.error;
    expect(new Date(row.data.proximo_vencimento as string).toISOString(), "fim do pago ≠ vencimento pago + 1 ciclo, 23:59:59 em São Paulo").toBe(endOfDayInArePaulo(endOfPaid));
    expect(double.asaas.chamadas.some((c) => c.metodo === "GET" && c.caminho === "/v3/subscriptions" && c.query.includeDeleted === "true"), "a releitura não pediu includeDeleted").toBe(true);
    await pB.goto("/app/settings/billing");
    await expect(pB.getByText(new RegExp(`Cancelada, acesso até ${dayEMonth(endOfPaid)}`))).toBeVisible();
    expect(await pB.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await pB.screenshot({ path: `${EVIDENCE}/billing-asaas-cancelada.png`, fullPage: true });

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
