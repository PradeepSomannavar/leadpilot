



import { randomUUID } from "node:crypto";

import { ProviderError } from "@/lib/cobranca/provedores/contrato";
import { ASAAS_API_BASE, createAsaasAdapter } from "@/lib/cobranca/provedores/asaas";

import { generateCpf, todayInSaoPaulo, addBillingCycle } from "../tests/e2e/fixtures/provedor-de-cobranca-asaas";

const key = process.env.ASAAS_SANDBOX_API_KEY ?? "";
if (!key) {
  console.error("✗ falta ASAAS_SANDBOX_API_KEY");
  process.exit(2);
}
if (!key.startsWith("$aact_hmlg_")) {
  console.error("✗ RECUSADO: o smoke só roda com chave do SANDBOX ($aact_hmlg_). Chave de produção nunca.");
  process.exit(3);
}

class FailureOfSmoke extends Error {}
function failure(msg: string): never {
  throw new FailureOfSmoke(msg);
}

const divergences: string[] = [];
function divergence(msg: string): void {
  divergences.push(msg);
  console.error(`✗ DIVERGÊNCIA: ${msg}`);
}
function ok(msg: string): void {
  console.info(`✓ ${msg}`);
}
const UA = "smoke-cobranca/1.0";
const codeOfError = (j: Record<string, unknown>) => JSON.stringify((j.errors as Array<{ code?: string }> | undefined)?.[0]?.code ?? "");


async function raw(base: string, methodLocal: "GET" | "POST" | "PUT" | "DELETE", path: string, bodyLocal?: unknown, ua: string | null = UA) {
  const headers: Record<string, string> = { access_token: key };
  if (ua !== null) headers["user-agent"] = ua;
  if (bodyLocal !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(`${base}${path}`, { method: methodLocal, headers, body: bodyLocal === undefined ? undefined : JSON.stringify(bodyLocal) });
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: r.status, json };
}
async function sandbox(methodLocal2: "GET" | "POST" | "PUT" | "DELETE", pathLocal: string, bodyLocal2?: unknown): Promise<Record<string, unknown>> {
  const r = await raw(ASAAS_API_BASE.teste, methodLocal2, pathLocal, bodyLocal2);
  if (r.status >= 400) failure(`${methodLocal2} ${pathLocal.split("?")[0]} → ${r.status} ${codeOfError(r.json)}`);
  return r.json;
}
type BillingRaw = { id: string; dueDate: string; status: string; value: number };
const billsFromSubscription = async (id: string) => ((await sandbox("GET", `/payments?subscription=${id}&limit=100`)).data ?? []) as BillingRaw[];
const endOfDay = (d: string) => new Date(`${d}T23:59:59-03:00`).toISOString();
const daysAfter = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const webhooksOfSmoke = async (url: string) =>
  (((await sandbox("GET", "/webhooks?limit=100")).data ?? []) as Array<{ id: string; url: string | null; events?: string[] }>).filter((x) => ((x.url ?? "").split("?")[0] ?? "") === url);

const orgId = randomUUID();
const adapter = createAsaasAdapter({ lerChave: async () => key, marca: `smoke-${orgId.slice(0, 8)}` });
const plan = { id: randomUUID(), nome: "Smoke mensal", precoCents: 4990, moeda: "BRL" as const, intervalo: "mes" as const };
const newValue = { id: randomUUID(), nome: "Smoke maior", precoCents: 9990, moeda: "BRL" as const, intervalo: "mes" as const };
const urlOfWebhook = `https://example.com/api/v1/webhooks/cobranca/asaas-smoke-${orgId}`;
const document = generateCpf();
let customerLocal: string | null = null;
let subscription: string | null = null;
let webhook: string | null = null;
let customerAlphanumeric: string | null = null;
let customerFuture: string | null = null;
let futureSubscription: string | null = null;


async function primary(): Promise<void> {
try {

  const inSandbox = await raw(ASAAS_API_BASE.teste, "GET", "/customers?limit=1");
  const inProduction = await raw(ASAAS_API_BASE.producao, "GET", "/customers?limit=1");
  if (inSandbox.status !== 200) failure(`sandbox respondeu ${inSandbox.status} à chave do sandbox`);
  if (inProduction.status !== 401) failure(`produção respondeu ${inProduction.status} à chave do sandbox (esperado 401: é isso que sustenta modo e base pelo prefixo)`);
  ok(`bases: ${ASAAS_API_BASE.teste} → 200; ${ASAAS_API_BASE.producao} → 401`);
  const withoutUa = await raw(ASAAS_API_BASE.teste, "GET", "/customers?limit=1", undefined, null);
  ok(`User-Agent padrão do Node → ${withoutUa.status} (registre no PR; o adaptador manda o próprio)`);

  const t = await adapter.testarChave({ modoExigido: "teste" });
  if (!t.ok || t.modo !== "teste") failure(`testarChave: ${JSON.stringify(t)}`);
  ok("testarChave: sandbox = teste");


  customerLocal = await adapter.garantirCliente({ id: orgId, nome: "Smoke", email: `smoke+${orgId.slice(0, 8)}@example.com`, documento: document });
  if ((await adapter.garantirCliente({ id: orgId, nome: "Smoke", email: `smoke+${orgId.slice(0, 8)}@example.com`, documento: document })) !== customerLocal) {
    failure("garantirCliente duplicou o cliente (externalReference)");
  }
  if (!(await adapter.clienteExiste(customerLocal)) || (await adapter.clienteExiste("cus_000000000000"))) failure("clienteExiste");
  ok("cliente: reaproveitado por externalReference; clienteExiste sim para o da conta, não para o inexistente");

  const notifications = await raw(ASAAS_API_BASE.teste, "GET", `/customers/${customerLocal}/notifications`);
  const noticesOfAsaas = (notifications.json.data ?? []) as Array<Record<string, unknown>>;
  const enabled = noticesOfAsaas.filter((n) => Object.entries(n).some(([k, v]) => /EnabledForCustomer$/.test(k) && v === true)).length;
  ok(`notificações do Asaas ao pagador (cliente criado com notificationDisabled): HTTP ${notifications.status}; ${enabled} de ${noticesOfAsaas.length} configuradas com algum canal ligado; ENTREGA não medida (a configuração por notificação não prova se a flag do cliente barra o envio)`);


  const alpha = await raw(ASAAS_API_BASE.teste, "POST", "/customers", { name: "Smoke alfanumérico", cpfCnpj: "12ABC34501DE35", externalReference: `${orgId}-alfa` });
  customerAlphanumeric = alpha.status === 200 ? String(alpha.json.id) : null;
  ok(`CNPJ alfanumérico → ${alpha.status} ${alpha.status === 200 ? "aceito" : codeOfError(alpha.json)} (registre no PR)`);


  const start = await adapter.iniciarAssinatura({ clienteRef: customerLocal, orgId, plano: plan, trialAte: null, urlDeVolta: "https://example.com/app/settings/billing", chaveIdempotencia: randomUUID() });
  if (!/^https:\/\/[a-z.-]*asaas\.com\//.test(start.url)) failure("invoiceUrl fora de asaas.com, ou sem https");
  subscription = start.assinaturaRef;
  if (!subscription) failure("sem assinatura no sandbox depois de iniciarAssinatura");
  const sub = await sandbox("GET", `/subscriptions/${subscription}`);
  ok(`dateCreated da assinatura = ${String(sub.dateCreated)} (a ordenação assume AAAA-MM-DD; registre no PR)`);
  const generated = await billsFromSubscription(subscription);
  const first = [...generated].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  if (!first || first.dueDate !== todayInSaoPaulo()) failure(`1ª cobrança vence ${first?.dueDate}, esperado hoje em SP (${todayInSaoPaulo()})`);
  ok(`geração: ${generated.length} cobranças logo de saída; 1ª vence ${first.dueDate}; nextDueDate da assinatura = ${String(sub.nextDueDate)}`);


  if (generated.some((c) => c.dueDate >= String(sub.nextDueDate))) {
    divergence(`nextDueDate (${String(sub.nextDueDate)}) não está além de toda cobrança gerada: a §6.2 (proximoVencimento e a guarda do trocarPlano) parte do contrário — leve ao dono antes do merge (§16 3.10)`);
  }

  const ofDouble = 1;


  if (generated.length !== ofDouble) {
    divergence(`o sandbox gerou ${generated.length} cobranças NA CRIAÇÃO e o dublê gera ${ofDouble}: decida a régua (criação x geração assíncrona) antes de mexer no DUBLÊ (gerarDevidas) e no toHaveLength(1) da Task 20, não no smoke`);
  }



  const expires35 = daysAfter(todayInSaoPaulo(), 35);
  customerFuture = String(
    (await sandbox("POST", "/customers", { name: "Smoke futuro", cpfCnpj: generateCpf(), externalReference: `${orgId}-futuro`, notificationDisabled: true })).id,
  );
  futureSubscription = String(
    (await sandbox("POST", "/subscriptions", { customer: customerFuture, billingType: "UNDEFINED", value: 49.9, cycle: "MONTHLY", nextDueDate: expires35, description: "Smoke futuro" })).id,
  );
  const subFuture = await sandbox("GET", `/subscriptions/${futureSubscription}`);
  const generatedFuture = await billsFromSubscription(futureSubscription);
  ok(`1º vencimento em ${expires35}: geradas na criação = ${generatedFuture.length}; nextDueDate = ${String(subFuture.nextDueDate)}`);
  if (generatedFuture.length === 0) {
    divergence("com o 1º vencimento a 35 dias, nenhuma cobrança nasceu na criação: no teste grátis, o Assinar daria cobranca_ainda_nao_gerada (§6.2). Leve ao dono antes do merge");
  }
  if (generatedFuture.some((c) => c.dueDate >= String(subFuture.nextDueDate))) {
    divergence(`a 35 dias, o nextDueDate (${String(subFuture.nextDueDate)}) não está além da cobrança gerada (§16 3.10)`);
  }


  const pending = await adapter.lerSituacao({ clienteRef: customerLocal });
  if (pending.existe || pending.assinaturasVivas !== 1 || pending.jaPagou || pending.linkDePagamento === null) failure(`lerSituacao com só PENDING: ${pending.statusBruto}`);
  ok("só PENDING: existe=false, 1 viva, link de pagamento presente");


  try {
    await adapter.trocarPlano({ assinaturaRef: subscription, plano: newValue });
    failure("trocarPlano aceitou com o período em uso pendente");
  } catch (e) {
    if (!(e instanceof ProviderError) || e.codigo !== "pagamento_do_periodo_pendente") throw e;
  }
  ok("trocarPlano recusa com o período em uso pendente (pagamento_do_periodo_pendente)");


  await sandbox("POST", `/payments/${first.id}/receiveInCash`, { paymentDate: todayInSaoPaulo(), value: first.value, notifyCustomer: false });
  const paid = await adapter.lerSituacao({ clienteRef: customerLocal });
  const endExpected = endOfDay(addBillingCycle(first.dueDate, "MONTHLY"));
  if (!paid.existe || !paid.jaPagou || paid.emAtraso) failure(`lerSituacao depois do pagamento: ${paid.statusBruto}`);
  if (paid.proximoVencimento?.toISOString() !== endExpected) {
    failure(`proximoVencimento ${paid.proximoVencimento?.toISOString()} ≠ ${endExpected} (vencimento pago + 1 mês, 23:59:59 em São Paulo)`);
  }
  ok(`pago: existe, jaPagou; fim do período ${endExpected} (somarCiclo do dublê = calendário do Asaas)`);


  await adapter.trocarPlano({ assinaturaRef: subscription, plano: newValue });
  const after = await billsFromSubscription(subscription);
  const pendingLocal = after.filter((c) => c.status === "PENDING");
  if (pendingLocal.some((c) => c.value !== 99.9) || (await sandbox("GET", `/subscriptions/${subscription}`)).value !== 99.9) failure("trocarPlano não levou o valor novo às pendentes");
  if (after.find((c) => c.id === first.id)?.value !== 49.9) failure("trocarPlano mudou a cobrança já paga");
  ok(`trocarPlano (PUT): assinatura e ${pendingLocal.length} pendentes com R$ 99,90; a paga segue com R$ 49,90`);


  await adapter.cancelarNoFim(subscription);
  const without = ((await sandbox("GET", `/subscriptions?customer=${customerLocal}`)).data ?? []) as unknown[];
  const withValue = ((await sandbox("GET", `/subscriptions?customer=${customerLocal}&includeDeleted=true`)).data ?? []) as Array<{ id: string; deleted?: boolean }>;
  if (without.length !== 0 || !withValue.some((s) => s.id === subscription && s.deleted === true)) failure(`includeDeleted: sem=${without.length} com=${withValue.length}`);
  const canceled = await adapter.lerSituacao({ clienteRef: customerLocal });
  if (!canceled.cancelada || canceled.proximoVencimento?.toISOString() !== endExpected) failure(`depois do DELETE: ${canceled.statusBruto}`);
  const remaining = (await billsFromSubscription(subscription)).filter((c) => c.status === "PENDING");
  ok(`cancelar: sem includeDeleted a assinatura some; com ele, deleted=true; cancelada e o período pago fica; pendentes que sobraram = ${remaining.length} (a §6.2 passo 8 supõe 0)`);
  subscription = null;



  const w = await adapter.prepararWebhook(urlOfWebhook, "smoke@example.com");
  if ("manual" in w) {
    ok(`WEBHOOK MANUAL: a API recusou criar; a tela mostra o passo a passo (${w.manual.eventos.length} eventos)`);
  } else {
    await w.confirmar();
    const firstLocal = await webhooksOfSmoke(urlOfWebhook);
    webhook = firstLocal[0]?.id ?? null;
    if (firstLocal.length !== 1) failure(`webhooks com a URL do smoke: ${firstLocal.length}`);
    ok(`webhook por API: 1 endpoint com ${firstLocal[0]?.events?.length ?? 0} eventos; authToken de 43 caracteres aceito (não impresso)`);


    const ofNew = await adapter.prepararWebhook(urlOfWebhook, "smoke@example.com");
    if ("manual" in ofNew) {
      failure("a 2ª conexão caiu no ramo manual: a URL com ?conexao= foi recusada, e toda reconexão quebraria o aviso. Leve ao dono");
    }
    await ofNew.confirmar();
    const afterLocal = await webhooksOfSmoke(urlOfWebhook);
    webhook = afterLocal[0]?.id ?? null;
    if (afterLocal.length !== 1 || afterLocal[0]?.id === firstLocal[0]?.id) failure(`reconexão: ${afterLocal.length} webhooks com a URL do smoke, e o que sobrou ${afterLocal[0]?.id === firstLocal[0]?.id ? "é o ANTIGO" : "é o novo"}`);
    ok("reconexão: criou de novo pela API (URL com ?conexao=), e o confirmar deixou só o novo");

    const third = await adapter.prepararWebhook(urlOfWebhook, "smoke@example.com");
    if ("manual" in third) failure("a 3ª conexão caiu no ramo manual");
    else await third.desfazer();
    const afterUndo = await webhooksOfSmoke(urlOfWebhook);
    if (afterUndo.length !== 1 || afterUndo[0]?.id !== afterLocal[0]?.id) failure(`desfazer: ${afterUndo.length} avisos, e o anterior ${afterUndo[0]?.id === afterLocal[0]?.id ? "ficou" : "SUMIU"}`);
    ok("desfazer apagou só o novo; o aviso anterior continua");
  }

  if (futureSubscription) {
    ok(`releitura final da assinatura a 35 dias: ${(await billsFromSubscription(futureSubscription)).length} cobranças`);
  }
  if (divergences.length > 0) failure(`${divergences.length} divergência(s) com o dublê/spec; leve ao dono (lista acima)`);
} catch (e) {
  console.error(`✗ SMOKE ASAAS FAIL: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {

  for (const x of await webhooksOfSmoke(urlOfWebhook).catch(() => [])) await raw(ASAAS_API_BASE.teste, "DELETE", `/webhooks/${x.id}`).catch(() => null);
  if (webhook) await raw(ASAAS_API_BASE.teste, "DELETE", `/webhooks/${webhook}`).catch(() => null);
  if (subscription) await raw(ASAAS_API_BASE.teste, "DELETE", `/subscriptions/${subscription}`).catch(() => null);
  if (customerLocal) await raw(ASAAS_API_BASE.teste, "DELETE", `/customers/${customerLocal}`).catch(() => null);
  if (customerAlphanumeric) await raw(ASAAS_API_BASE.teste, "DELETE", `/customers/${customerAlphanumeric}`).catch(() => null);
  if (futureSubscription) await raw(ASAAS_API_BASE.teste, "DELETE", `/subscriptions/${futureSubscription}`).catch(() => null);
  if (customerFuture) await raw(ASAAS_API_BASE.teste, "DELETE", `/customers/${customerFuture}`).catch(() => null);
}
if (process.exitCode !== 1) console.info("✓ SMOKE ASAAS OK");
}
void primary();
