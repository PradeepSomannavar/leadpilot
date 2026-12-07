import { randomBytes, randomInt } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

const TIMEZONE = "America/Sao_Paulo";
const ADVANCE_DAYS = 40;
const DAY_MS = 86_400_000;
const EVENTS_KNOWN = new Set([
  "PAYMENT_CREATED", "PAYMENT_UPDATED", "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_OVERDUE",
  "PAYMENT_DELETED", "PAYMENT_RESTORED", "PAYMENT_REFUNDED", "PAYMENT_CHARGEBACK_REQUESTED",
  "SUBSCRIPTION_CREATED", "SUBSCRIPTION_UPDATED", "SUBSCRIPTION_INACTIVATED", "SUBSCRIPTION_DELETED",
]);

export type AsaasCycle = "MONTHLY" | "YEARLY";

export interface AsaasSubscription {
  id: string;
  customer: string;
  value: number;
  cycle: AsaasCycle;
  nextDueDate: string;
  description: string;
  externalReference: string | null;
  status: "ACTIVE" | "INACTIVE" | "EXPIRED";
  deleted: boolean;
  dateCreated: string;
  ordem: number;
}
export interface AsaasCharge {
  id: string;
  customer: string;
  subscription: string;
  value: number;
  status: "PENDING" | "OVERDUE" | "CONFIRMED" | "RECEIVED";
  dueDate: string;
  billingType: "UNDEFINED" | "PIX" | "CREDIT_CARD";
  callback?: { successUrl: string; autoRedirect: boolean };
  paymentDate: string | null;
  confirmedDate: string | null;
  deleted: boolean;
  dateCreated: string;
  ordem: number;
}
interface CustomerAsaas { id: string; name: string; email: string; cpfCnpj: string; externalReference: string | null }
interface WebhookAsaas { id: string; name: string; url: string; email: string; authToken: string; events: string[] }

export interface AsaasCall {
  metodo: string;
  caminho: string;
  query: Record<string, string>;
  corpo: Record<string, unknown> | null;
  chave: string | null;
  userAgent: string | null;
  contentType: string | null;
}
export interface DeliveredAsaasNotice { eventoId: string; evento: string; status: number }

export interface AsaasDouble {
  readonly chamadas: readonly AsaasCall[];
  readonly avisos: readonly DeliveredAsaasNotice[];
  urlDoWebhook(): string | null;
  tokenDoWebhook(): string | null;
  eventosDoWebhook(): readonly string[];
  clienteDaOrg(orgId: string): string | null;
  cobrancasDe(customer: string): readonly AsaasCharge[];
  assinaturasDe(customer: string): readonly AsaasSubscription[];
  recusarCriacaoDeWebhook(refuse: boolean): void;
  contaSemDominio(without: boolean): void;
  pagar(billing: string, shape: "pix" | "cartao"): Promise<void>;
  vencer(customer: string): Promise<string>;
  enviarAvisoForjado(customer: string): Promise<number>;
  enviarAvisoMentiroso(customer: string): Promise<number>;
}

export interface AsaasDialect {
  api(req: IncomingMessage, res: ServerResponse, url: URL, bruto: string): Promise<void>;
  pagina(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void>;
  readonly controle: AsaasDouble;
}

const dayCivil = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
export const todayInSaoPaulo = (now: Date = new Date()): string => dayCivil.format(now);
const sumDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export function addBillingCycle(date: string, cycle: AsaasCycle): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + (cycle === "YEARLY" ? 12 : 1), 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

const PESOS_CPF_1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CPF_2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_CNPJ_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
function digitChecker(digits: number[], pesos: number[]): number {
  const rest = digits.reduce((sum, d, i) => sum + d * (pesos[i] ?? 0), 0) % 11;
  return rest < 2 ? 0 : 11 - rest;
}
export function validDocument(doc: string): boolean {
  if (!/^(\d{11}|\d{14})$/.test(doc) || /^(\d)\1+$/.test(doc)) return false;
  const d = [...doc].map(Number);
  const [p1, p2] = doc.length === 11 ? [PESOS_CPF_1, PESOS_CPF_2] : [PESOS_CNPJ_1, PESOS_CNPJ_2];
  const n = d.length - 2;
  return digitChecker(d.slice(0, n), p1) === d[n] && digitChecker(d.slice(0, n + 1), p2) === d[n + 1];
}
function complete(base: number[], p1: number[], p2: number[]): string {
  const one = digitChecker(base, p1);
  return [...base, one, digitChecker([...base, one], p2)].join("");
}
const aleatorios = (n: number) => Array.from({ length: n }, () => randomInt(10));
export const generateCpf = (): string => complete(aleatorios(9), PESOS_CPF_1, PESOS_CPF_2);
export const generateCnpj = (): string => complete([...aleatorios(8), 0, 0, 0, 1], PESOS_CNPJ_1, PESOS_CNPJ_2);

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const inReais = (v: number) => Number.isFinite(v) && v >= 5 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const reais = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;
const dateBr = (d: string) => d.split("-").reverse().join("/");

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
function error(res: ServerResponse, status: number, code: string, description: string): void {
  json(res, status, { errors: [{ code, description }] });
}
function pageHtml(res: ServerResponse, status: number, titulo: string, body: string): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title></head><body><h1>${titulo}</h1>${body}</body></html>`);
}

export function createAsaasDialect(baseCurrent: () => string): AsaasDialect {
  let order = 0;
  let refuseWebhook = false;
  let withoutDominio = false;
  const calls: AsaasCall[] = [];
  const notices: DeliveredAsaasNotice[] = [];
  const customers = new Map<string, CustomerAsaas>();
  const signatures = new Map<string, AsaasSubscription>();
  const charges = new Map<string, AsaasCharge>();
  const webhooks: WebhookAsaas[] = [];

  const next = () => (order += 1);
  const newId = (prefix: string) => `${prefix}_${randomBytes(6).toString("hex")}`;
  const urlOfInvoice = (c: AsaasCharge) => `${baseCurrent()}/i/${c.id}`;
  const list = (dateLocal: unknown[], q: Record<string, string>) => {
    const offset = Number(q.offset ?? "0");
    const limit = Number(q.limit ?? "10");
    return { object: "list", hasMore: offset + limit < dateLocal.length, totalCount: dateLocal.length, limit, offset, data: dateLocal.slice(offset, offset + limit) };
  };
  const objCustomer = (c: CustomerAsaas) => ({
    object: "customer", id: c.id, name: c.name, email: c.email, cpfCnpj: c.cpfCnpj, externalReference: c.externalReference, deleted: false,
  });
  const objSignature = (a: AsaasSubscription) => ({
    object: "subscription", id: a.id, dateCreated: a.dateCreated, customer: a.customer, billingType: "UNDEFINED", cycle: a.cycle,
    value: a.value, nextDueDate: a.nextDueDate, endDate: null, description: a.description, status: a.status, deleted: a.deleted,
    externalReference: a.externalReference,
  });
  const objBilling = (c: AsaasCharge) => ({
    object: "payment", id: c.id, dateCreated: c.dateCreated, customer: c.customer, subscription: c.subscription, value: c.value,
    callback: c.callback,
    netValue: c.value, billingType: c.billingType, status: c.status, dueDate: c.dueDate, originalDueDate: c.dueDate,
    paymentDate: c.paymentDate, clientPaymentDate: c.paymentDate, confirmedDate: c.confirmedDate, invoiceUrl: urlOfInvoice(c), deleted: c.deleted,
  });
  const objWebhook = (w: WebhookAsaas) => ({
    object: "webhook", id: w.id, name: w.name, url: w.url, email: w.email, enabled: true, interrupted: false, apiVersion: 3,
    hasAuthToken: true, sendType: "SEQUENTIALLY", events: w.events,
  });
  const byExpiration = (x: AsaasCharge, y: AsaasCharge) => x.dueDate.localeCompare(y.dueDate) || x.ordem - y.ordem;
  const chargesOf = (customer: string) => [...charges.values()].filter((c) => c.customer === customer && !c.deleted).sort(byExpiration);
  const ofSignature = (id: string) => [...charges.values()].filter((c) => c.subscription === id && !c.deleted).sort(byExpiration);
  const signaturesOf = (customer: string) => [...signatures.values()].filter((a) => a.customer === customer).sort((x, y) => y.ordem - x.ordem);

  async function send(event: string, object: { object: string }): Promise<void> {
    const field = object.object === "payment" ? "payment" : "subscription";
    for (const w of webhooks.filter((h) => h.events.includes(event))) {
      const id = `evt_${randomBytes(16).toString("hex")}&${next()}`;
      const body = JSON.stringify({ id, event: event, dateCreated: new Date().toISOString().slice(0, 19).replace("T", " "), [field]: object });
      const r = await fetch(w.url, {
        method: "POST",
        headers: { "content-type": "application/json", "asaas-access-token": w.authToken, "user-agent": "Asaas_Hmlg/3.0" },
        body: body,
      });
      notices.push({ eventoId: id, evento: event, status: r.status });
      if (!r.ok) throw new Error(`o app respondeu ${r.status} ao aviso ${event}: ${(await r.text()).slice(0, 300)}`);
    }
  }

  async function generateDue(a: AsaasSubscription, onlyFirst = false): Promise<void> {
    const limitLocal = onlyFirst ? a.nextDueDate : sumDays(todayInSaoPaulo(), ADVANCE_DAYS);
    while (!a.deleted && a.status === "ACTIVE" && a.nextDueDate <= limitLocal) {
      const c: AsaasCharge = {
        id: newId("pay"), customer: a.customer, subscription: a.id, value: a.value, status: "PENDING", dueDate: a.nextDueDate,
        billingType: "UNDEFINED", paymentDate: null, confirmedDate: null, deleted: false, dateCreated: todayInSaoPaulo(), ordem: next(),
      };
      charges.set(c.id, c);
      a.nextDueDate = addBillingCycle(a.nextDueDate, a.cycle);
      await send("PAYMENT_CREATED", objBilling(c));
    }
  }

  async function pay(id: string, shape: "pix" | "cartao"): Promise<void> {
    const c = charges.get(id);
    if (!c || c.deleted) throw new Error(`cobrança ${id} não existe no dublê`);
    if (c.status !== "PENDING" && c.status !== "OVERDUE") return;
    const today = todayInSaoPaulo();
    c.status = shape === "pix" ? "RECEIVED" : "CONFIRMED";
    c.billingType = shape === "pix" ? "PIX" : "CREDIT_CARD";
    c.confirmedDate = today;
    c.paymentDate = shape === "pix" ? today : null;
    await send(shape === "pix" ? "PAYMENT_RECEIVED" : "PAYMENT_CONFIRMED", objBilling(c));
    const a = signatures.get(c.subscription);
    if (a) await generateDue(a);
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL, bruto: string): Promise<void> {
    const metodo = req.method ?? "GET";
    const cab = (name: string) => (typeof req.headers[name] === "string" ? (req.headers[name] as string) : null);
    const query: Record<string, string> = Object.fromEntries(url.searchParams);
    let body: Record<string, unknown> | null = null;
    try {
      const read: unknown = bruto === "" ? null : JSON.parse(bruto);
      body = read !== null && typeof read === "object" && !Array.isArray(read) ? (read as Record<string, unknown>) : null;
    } catch {
      body = null;
    }
    const p = url.pathname;
    const key = cab("access_token");
    const userAgent = cab("user-agent");
    const contentType = cab("content-type");
    calls.push({ metodo, caminho: p, query, corpo: body, chave: key, userAgent, contentType });

    if (url.search.includes("aact_") || "access_token" in query) return error(res, 400, "invalid_request", "chave de API em query string");
    if (key?.startsWith("$aact_prod_")) return error(res, 401, "invalid_environment", "chave de produção no sandbox");
    if (!key || !/^\$aact_hmlg_\S{8,}$/.test(key)) return error(res, 401, "invalid_access_token", "A chave de API fornecida é inválida");
    if (!userAgent || /^(node|undici)\b/i.test(userAgent)) return error(res, 400, "invalid_user_agent", "o Asaas exige um User-Agent próprio (spec §6.2)");
    if ((metodo === "POST" || metodo === "PUT") && (!contentType?.startsWith("application/json") || body === null)) {
      return error(res, 400, "invalid_body", "corpo JSON obrigatório");
    }
    const c = body ?? {};

    if (metodo === "GET" && p === "/v3/customers") {
      const dateLocal = [...customers.values()].filter((x) => !query.externalReference || x.externalReference === query.externalReference);
      return json(res, 200, list(dateLocal.map(objCustomer), query));
    }
    const customerUnico = /^\/v3\/customers\/([^/]+)$/.exec(p);
    if (metodo === "GET" && customerUnico) {
      const x = customers.get(customerUnico[1] ?? "");
      return x ? json(res, 200, objCustomer(x)) : error(res, 404, "not_found", "Cliente não encontrado.");
    }
    if (metodo === "POST" && p === "/v3/customers") {
      const name = text(c.name).trim();
      const doc = text(c.cpfCnpj);
      if (name === "") return error(res, 400, "invalid_name", "O nome do cliente é obrigatório.");
      if (!validDocument(doc)) return error(res, 400, "invalid_cpfCnpj", "O CPF/CNPJ informado é inválido.");
      const x: CustomerAsaas = { id: newId("cus"), name: name, email: text(c.email), cpfCnpj: doc, externalReference: text(c.externalReference) || null };
      customers.set(x.id, x);
      return json(res, 200, objCustomer(x));
    }

    if (metodo === "GET" && p === "/v3/webhooks") return json(res, 200, list(webhooks.map(objWebhook), query));
    if (metodo === "POST" && p === "/v3/webhooks") {
      if (refuseWebhook) return error(res, 403, "insufficient_permission", "A chave não tem permissão para gerenciar webhooks.");
      const events = Array.isArray(c.events) ? c.events.filter((e): e is string => typeof e === "string") : [];
      const token = text(c.authToken);
      const email = text(c.email);
      const destination = text(c.url);
      if (destination === "" || email === "") return error(res, 400, "invalid_webhook", "url e email são obrigatórios.");
      if (events.length === 0 || events.some((e) => !EVENTS_KNOWN.has(e))) return error(res, 400, "invalid_events", "Eventos inválidos.");
      if (token.length < 32 || token.length > 255) return error(res, 400, "invalid_authToken", "O authToken deve ter de 32 a 255 caracteres.");
      if (c.enabled !== true || c.interrupted !== false || c.sendType !== "SEQUENTIALLY") {
        return error(res, 400, "invalid_webhook", "a spec manda enabled:true, interrupted:false e sendType SEQUENTIALLY");
      }
      if (webhooks.some((x) => x.url === destination)) return error(res, 400, "invalid_object", "Já existe um webhook com esta URL.");
      const w: WebhookAsaas = { id: newId("wh"), name: text(c.name), url: destination, email, authToken: token, events: events };
      webhooks.push(w);
      return json(res, 200, objWebhook(w));
    }
    const webhookUnico = /^\/v3\/webhooks\/([^/]+)$/.exec(p);
    if (metodo === "DELETE" && webhookUnico) {
      const target = webhookUnico[1] ?? "";
      const i = webhooks.findIndex((w) => w.id === target);
      if (i === -1) return error(res, 404, "not_found", "Webhook não encontrado.");
      webhooks.splice(i, 1);
      return json(res, 200, { deleted: true, id: target });
    }

    if (metodo === "GET" && p === "/v3/subscriptions") {
      const dateLocal = signaturesOf(query.customer ?? "")
        .filter((a) => query.includeDeleted === "true" || !a.deleted)
        .filter((a) => !query.status || a.status === query.status);
      return json(res, 200, list(dateLocal.map(objSignature), query));
    }
    if (metodo === "POST" && p === "/v3/subscriptions") {
      const customer = text(c.customer);
      const value = typeof c.value === "number" ? c.value : Number.NaN;
      const cycle: AsaasCycle | null = c.cycle === "MONTHLY" ? "MONTHLY" : c.cycle === "YEARLY" ? "YEARLY" : null;
      const expiration = text(c.nextDueDate);
      if (!customers.has(customer)) return error(res, 400, "invalid_customer", "Cliente inexistente.");
      if (withoutDominio && c.callback !== undefined) return error(res, 400, "invalid_callback", "Configuração de domínio ausente na conta.");
      if (c.billingType !== "UNDEFINED") return error(res, 400, "invalid_billingType", "a spec manda billingType UNDEFINED (o pagador escolhe Pix, boleto ou cartão)");
      if (!inReais(value)) return error(res, 400, "invalid_value", "valor em reais, a partir de 5,00, com até 2 casas");
      if (cycle === null) return error(res, 400, "invalid_cycle", "ciclo inválido");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiration) || expiration < todayInSaoPaulo()) {
        return error(res, 400, "invalid_nextDueDate", "nextDueDate não pode estar no passado (data civil de São Paulo).");
      }
      const a: AsaasSubscription = {
        id: newId("sub"), customer: customer, value: value, cycle: cycle, nextDueDate: expiration, description: text(c.description),
        externalReference: text(c.externalReference) || null, status: "ACTIVE", deleted: false, dateCreated: todayInSaoPaulo(), ordem: next(),
      };
      signatures.set(a.id, a);
      await generateDue(a, true);
      await send("SUBSCRIPTION_CREATED", objSignature(a));
      return json(res, 200, objSignature(a));
    }
    const signatureSingle = /^\/v3\/subscriptions\/([^/]+)(\/payments)?$/.exec(p);
    if (signatureSingle) {
      const a = signatures.get(signatureSingle[1] ?? "");
      if (!a) return error(res, 404, "not_found", "Assinatura não encontrada.");
      if (signatureSingle[2]) {
        return metodo === "GET" ? json(res, 200, list(ofSignature(a.id).map(objBilling), query)) : error(res, 405, "invalid_request", "só GET");
      }
      if (metodo === "GET") return json(res, 200, objSignature(a));
      if (metodo === "PUT") {
        const value = typeof c.value === "number" ? c.value : Number.NaN;
        if (a.deleted) return error(res, 400, "invalid_action", "Signature removed.");
        if (!inReais(value)) return error(res, 400, "invalid_value", "valor em reais, a partir de 5,00, com até 2 casas");
        if (c.updatePendingPayments !== true) return error(res, 400, "invalid_request", "a spec manda updatePendingPayments:true (§6.2 e §16 3.10)");
        a.value = value;
        if (typeof c.description === "string") a.description = c.description;
        for (const x of ofSignature(a.id)) if (x.status === "PENDING") x.value = value;
        await send("SUBSCRIPTION_UPDATED", objSignature(a));
        return json(res, 200, objSignature(a));
      }
      if (metodo === "DELETE") {
        a.deleted = true;
        const removed = ofSignature(a.id).filter((x) => x.status === "PENDING" || x.status === "OVERDUE");
        for (const x of removed) x.deleted = true;
        await send("SUBSCRIPTION_DELETED", objSignature(a));
        for (const x of removed) await send("PAYMENT_DELETED", objBilling(x));
        return json(res, 200, { deleted: true, id: a.id });
      }
    }
    const paymentUnico = /^\/v3\/payments\/([^/]+)$/.exec(p);
    if (metodo === "PUT" && paymentUnico) {
      const payment = charges.get(paymentUnico[1] ?? "");
      if (!payment || payment.deleted) return error(res, 404, "not_found", "Cobrança não encontrada.");
      if (withoutDominio && c.callback !== undefined) return error(res, 400, "invalid_callback", "Configuração de domínio ausente na conta.");
      const callback = c.callback;
      if (callback === null || typeof callback !== "object" || Array.isArray(callback))
        return error(res, 400, "invalid_object", "callback inválido");
      const { successUrl, autoRedirect } = callback as Record<string, unknown>;
      if (typeof successUrl !== "string" || !URL.canParse(successUrl) || typeof autoRedirect !== "boolean")
        return error(res, 400, "invalid_object", "callback inválido");
      const retorno = new URL(successUrl);
      if (!["http:", "https:"].includes(retorno.protocol) || retorno.username || retorno.password || retorno.hash)
        return error(res, 400, "invalid_object", "callback inválido");
      payment.callback = { successUrl, autoRedirect };
      return json(res, 200, objBilling(payment));
    }
    if (metodo === "GET" && p === "/v3/payments") {
      const dateLocal = [...charges.values()]
        .filter((x) => !x.deleted
          && (!query.subscription || x.subscription === query.subscription)
          && (!query.customer || x.customer === query.customer)
          && (!query.status || x.status === query.status))
        .sort((x, y) => byExpiration(y, x));
      return json(res, 200, list(dateLocal.map(objBilling), query));
    }
    return error(res, 404, "not_found", `rota não implementada no dublê: ${metodo} ${p}`);
  }

  async function page(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const find = /^\/i\/([^/]+)(?:\/(pix|cartao))?$/.exec(url.pathname);
    const c = charges.get(find?.[1] ?? "");
    if (!find || !c || c.deleted) return pageHtml(res, 404, "Cobrança não encontrada", "<p>Cobrança desconhecida.</p>");
    const shape = find[2];
    if (req.method === "POST" && (shape === "pix" || shape === "cartao")) {
      await pay(c.id, shape);
      res.writeHead(303, { location: `/i/${c.id}` });
      return void res.end();
    }
    const open = c.status === "PENDING" || c.status === "OVERDUE";
    return pageHtml(res, 200, "Fatura de teste do Asaas", `<p>${reais(c.value)} · vence em ${dateBr(c.dueDate)}</p>` + (open
      ? `<form method="post" action="/i/${c.id}/pix"><button type="submit">Pagar com Pix de teste</button></form>`
        + `<form method="post" action="/i/${c.id}/cartao"><button type="submit">Pagar com cartão de teste</button></form>`
      : "<p>Pagamento confirmado</p>"));
  }

  async function sendNoticeManual(token: string, customer: string): Promise<number> {
    const w = webhooks.at(-1);
    if (!w) throw new Error("sem webhook registrado");
    const id = `evt_${randomBytes(16).toString("hex")}&${next()}`;
    const body = JSON.stringify({ id, event: "PAYMENT_RECEIVED", dateCreated: "2026-01-01 00:00:00",
      payment: { object: "payment", id: "pay_inventado", customer: customer, status: "RECEIVED", value: 9999, paymentDate: todayInSaoPaulo() } });
    const r = await fetch(w.url, { method: "POST", body: body, headers: { "content-type": "application/json", "asaas-access-token": token } });
    notices.push({ eventoId: id, evento: "PAYMENT_RECEIVED", status: r.status });
    return r.status;
  }

  const control: AsaasDouble = {
    chamadas: calls,
    avisos: notices,
    urlDoWebhook: () => webhooks.at(-1)?.url ?? null,
    tokenDoWebhook: () => webhooks.at(-1)?.authToken ?? null,
    eventosDoWebhook: () => webhooks.at(-1)?.events ?? [],
    clienteDaOrg: (orgId) => [...customers.values()].find((x) => x.externalReference === orgId)?.id ?? null,
    cobrancasDe: chargesOf,
    assinaturasDe: signaturesOf,
    recusarCriacaoDeWebhook: (refuse) => {
      refuseWebhook = refuse;
    },
    contaSemDominio: (without) => {
      withoutDominio = without;
    },
    pagar: pay,
    async vencer(customer) {
      const c = chargesOf(customer).find((x) => x.status === "PENDING");
      if (!c) throw new Error(`cliente ${customer} sem cobrança pendente no dublê`);
      c.status = "OVERDUE";
      c.dueDate = sumDays(todayInSaoPaulo(), -1);
      await send("PAYMENT_OVERDUE", objBilling(c));
      return urlOfInvoice(c);
    },
    enviarAvisoForjado: (customer) => sendNoticeManual(randomBytes(32).toString("hex"), customer),
    enviarAvisoMentiroso: (customer) => sendNoticeManual(webhooks.at(-1)?.authToken ?? "", customer),
  };
  return { api, pagina: page, controle: control };
}