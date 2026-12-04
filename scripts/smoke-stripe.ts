



import { randomUUID } from "node:crypto";

import { criarAdaptadorStripe, emFormulario, modoDaChaveStripe, STRIPE_API_BASE, STRIPE_VERSION } from "@/lib/cobranca/provedores/stripe";

const key = process.env.STRIPE_TEST_SECRET_KEY ?? "";
if (!key) {
  console.error("✗ falta STRIPE_TEST_SECRET_KEY");
  process.exit(2);
}
if (modoDaChaveStripe(key) !== "teste") {
  console.error("✗ RECUSADO: o smoke só roda com chave de TESTE (sk_test_ ou rk_test_). Chave de produção nunca.");
  process.exit(3);
}



function failure(msg: string): never {
  throw new Error(`SMOKE STRIPE FAIL: ${msg}`);
}
function ok(msg: string): void {
  console.info(`✓ ${msg}`);
}


async function stripe(methodLocal: "GET" | "POST" | "DELETE", path: string, bodyLocal?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await fetch(`${STRIPE_API_BASE}${path}`, {
    method: methodLocal,
    headers: {
      authorization: `Bearer ${key}`,
      "stripe-version": STRIPE_VERSION,
      ...(bodyLocal ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: bodyLocal ? emFormulario(bodyLocal) : undefined,
  });
  const json = (await r.json()) as Record<string, unknown>;
  if (!r.ok) failure(`${methodLocal} ${path.split("?")[0]} → ${r.status} ${JSON.stringify((json.error as { code?: string } | undefined)?.code ?? "")}`);
  return json;
}

async function main(): Promise<void> {
  const orgId = randomUUID();
  const adapter = criarAdaptadorStripe({ lerChave: async () => key, marca: `smoke-${orgId.slice(0, 8)}` });
  const plan = { id: randomUUID(), nome: "Smoke mensal", precoCents: 4990, moeda: "BRL" as const, intervalo: "mes" as const };
  const newValue = { id: randomUUID(), nome: "Smoke maior", precoCents: 9990, moeda: "BRL" as const, intervalo: "mes" as const };
  const urlOfWebhook = `https://example.com/api/v1/webhooks/cobranca/stripe-smoke-${orgId}`;
  let customerLocal: string | null = null;
  let subscription: string | null = null;
  let endpoint: string | null = null;

  try {
    const t = await adapter.testarChave({ modoExigido: "teste" });
    if (!t.ok || t.modo !== "teste") failure(`testarChave: ${JSON.stringify(t)}`);
    const rejection = await adapter.testarChave({ modoExigido: "producao" });
    if (rejection.ok || rejection.motivo !== "modo_divergente") failure("modoExigido=producao aceitou chave de teste");
    ok(`chave de teste aceita na versão ${STRIPE_VERSION}; produção exigida recusa`);

    customerLocal = await adapter.garantirCliente({ id: orgId, nome: "Smoke", email: `smoke+${orgId.slice(0, 8)}@example.com`, documento: null });
    ok(`cliente ${customerLocal.slice(0, 8)}…`);
    if (!(await adapter.clienteExiste(customerLocal)) || (await adapter.clienteExiste("cus_NaoExisteNestaConta0"))) failure("clienteExiste");
    ok("clienteExiste: o da conta sim, o inexistente não (a guarda da troca de chave)");

    const checkout = await adapter.iniciarAssinatura({
      clienteRef: customerLocal, orgId, plano: plan, trialAte: null,
      urlDeVolta: "https://example.com/app/settings/billing", chaveIdempotencia: randomUUID(),
    });
    if (!checkout.url.startsWith("https://checkout.stripe.com/")) failure("checkout sem URL da Stripe");
    ok("Checkout em modo assinatura criado");

    const pm = await stripe("POST", "/payment_methods/pm_card_visa/attach", { customer: customerLocal });
    await stripe("POST", `/customers/${customerLocal}`, { invoice_settings: { default_payment_method: pm.id } });
    const created = await stripe("POST", "/subscriptions", {
      customer: customerLocal,
      items: [{ price_data: { currency: "brl", unit_amount: plan.precoCents, recurring: { interval: "month" }, product: `dc_plano_${plan.id}` } }],
      metadata: { organization_id: orgId, plano_id: plan.id },
    });
    subscription = String(created.id);

    const s = await adapter.lerSituacao({ clienteRef: customerLocal });
    const days = s.proximoVencimento ? (s.proximoVencimento.getTime() - Date.now()) / 86_400_000 : -1;
    if (!s.existe || s.emAtraso || !s.jaPagou || s.assinaturasVivas !== 1) failure(`lerSituacao: ${s.statusBruto}`);
    if (days < 27 || days > 32) failure(`current_period_end do item não é o fim do mês pago (dias=${days.toFixed(1)})`);
    ok(`lerSituacao: ativa, paga, fim do período em ${days.toFixed(1)} dias (current_period_end do item)`);

    await adapter.trocarPlano({ assinaturaRef: subscription, plano: newValue });
    const replaced = await stripe("GET", `/subscriptions/${subscription}`);
    const priceLocal = (replaced.items as { data: Array<{ price: { unit_amount: number } }> }).data[0]?.price.unit_amount;
    const invoices = (await stripe("GET", `/invoices?subscription=${subscription}&limit=10`)).data as unknown[];
    if (priceLocal !== newValue.precoCents || invoices.length !== 1) failure(`trocarPlano: preço=${priceLocal} faturas=${invoices.length}`);
    ok("trocarPlano: preço novo no item, nenhuma fatura de proração");

    await adapter.cancelarNoFim(subscription);
    const c = await adapter.lerSituacao({ clienteRef: customerLocal });
    if (!c.cancelaNoFim || !c.existe) failure("cancelarNoFim não aparece na leitura");
    ok("cancelarNoFim: segue ativa até o fim do período");

    const portal = await adapter.urlDeGerenciar({ clienteRef: customerLocal, urlDeVolta: "https://example.com/app" });
    if (!portal?.startsWith("https://billing.stripe.com/")) failure("portal sem URL da Stripe");
    ok("portal do cliente aberto com a configuração da instalação");

    const w = await adapter.prepararWebhook(urlOfWebhook, "smoke@example.com");
    if (!("segredo" in w) || !w.segredo.startsWith("whsec_")) failure("prepararWebhook sem segredo");
    await w.confirmar();
    const list = (await stripe("GET", "/webhook_endpoints?limit=100")).data as Array<{ id: string; url: string }>;
    const ours = list.filter((e) => e.url === urlOfWebhook);
    if (ours.length !== 1) failure(`endpoints com a URL do smoke: ${ours.length}`);
    endpoint = ours[0]?.id ?? null;
    ok("prepararWebhook + confirmar: um endpoint, segredo whsec_ devolvido (não impresso)");
  } finally {

    const clean = async (o: string, f: () => Promise<unknown>) => {
      try {
        await f();
      } catch (e) {
        console.error(`✗ limpeza (${o}) falhou: ${e instanceof Error ? e.message : "desconhecido"}`);
      }
    };
    if (endpoint) await clean("endpoint", () => stripe("DELETE", `/webhook_endpoints/${endpoint}`));
    if (subscription) await clean("assinatura", () => stripe("DELETE", `/subscriptions/${subscription}`));
    if (customerLocal) await clean("cliente", () => stripe("DELETE", `/customers/${customerLocal}`));
    for (const p of [plan, newValue]) await clean(`produto ${p.id}`, () => stripe("POST", `/products/dc_plano_${p.id}`, { active: false }));
  }
  console.info(`✓ SMOKE STRIPE OK (versão ${STRIPE_VERSION})`);
}

main().catch((e: unknown) => {
  console.error(`✗ ${e instanceof Error ? e.message : "SMOKE STRIPE ERRO desconhecido"}`);
  process.exitCode = 1;
});
