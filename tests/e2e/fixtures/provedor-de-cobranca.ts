import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { criarDialetoAsaas, type DubleAsaas } from "./provedor-de-cobranca-asaas";

const VERSION_MINIMAL = "2025-03-31";
const DAY_IN_S = 86_400;
const TERMINAIS = new Set(["canceled", "incomplete_expired"]);

type Interval = "month" | "year";

export interface AssinaturaDoDuble {
  id: string;
  customer: string;
  status: "trialing" | "active" | "past_due" | "canceled";
  created: number;
  cancel_at_period_end: boolean;
  trial_end: number | null;
  ended_at: number | null;
  current_period_start: number;
  current_period_end: number;
  product: string;
  unit_amount: number;
  interval: Interval;
  metadata: Record<string, string>;
  proration_behavior: string | null;
}
interface InvoiceOfDouble {
  id: string; customer: string; subscription: string; status: "open" | "paid";
  amount_due: number; amount_paid: number; created: number; paid_at: number | null;
}
interface SessionOfDouble {
  id: string; customer: string; client_reference_id: string | null; success_url: string; cancel_url: string;
  product: string; unit_amount: number; interval: Interval | null; trial_end: number | null;
  metadata: Record<string, string>; mode: "subscription" | "payment"; payment_status: "unpaid" | "paid" | null;
  status: "open" | "complete"; subscription: string | null; expires_at: number;
}
interface CustomerOfDouble { id: string; email: string; name: string; organizacao: string | null }
interface EndpointOfDouble { id: string; url: string; secret: string; eventos: string[]; marca: string }

export interface ChamadaRegistrada {
  metodo: string; caminho: string; query: Record<string, string>; corpo: Record<string, string>;
  autorizacao: string | null; versao: string | null; idempotencia: string | null;
}
export interface AvisoEntregue { eventoId: string; tipo: string; status: number }

export interface ProvedorDeCobrancaFalso {
  readonly base: string;
  readonly chamadas: readonly ChamadaRegistrada[];
  readonly avisos: readonly AvisoEntregue[];
  readonly falhas: readonly string[];
  urlDoWebhook(): string | null;
  segredoDoWebhook(): string | null;
  clienteDaOrg(orgId: string): string | null;
  assinaturaPrincipal(customer: string): AssinaturaDoDuble | null;

  cobrarAgora(customer: string): Promise<void>;

  atrasar(customer: string): Promise<string>;

  enviarAvisoForjado(customer: string): Promise<number>;

  readonly asaas: DubleAsaas;
  fechar(): Promise<void>;
}


export function assinarAviso(secret: string, body: string, t: number): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest("hex")}`;
}


export function portaDoDubleDaCobranca(): number {
  const bruto = process.env.COBRANCA_API_BASE_URL_TESTE ?? "";
  let url: URL;
  try {
    url = new URL(bruto);
  } catch {
    throw new Error(`COBRANCA_API_BASE_URL_TESTE ausente ou inválida (${JSON.stringify(bruto)}): rode pnpm e2e:env.`);
  }
  if (url.hostname !== "127.0.0.1" || url.port === "") {
    throw new Error("COBRANCA_API_BASE_URL_TESTE precisa ser http://127.0.0.1:<porta>.");
  }
  return Number(url.port);
}

const nowS = () => Math.floor(Date.now() / 1000);
const newId = (prefix: string) => `${prefix}_test_${randomBytes(8).toString("hex")}`;
const period = (i: Interval) => (i === "year" ? 365 : 30) * DAY_IN_S;
const reais = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapar = (text: string) => text.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}
function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
function errorOfApi(res: ServerResponse, status: number, message: string, code?: string): void {
  json(res, status, { error: { type: "invalid_request_error", message: message, ...(code ? { code: code } : {}) } });
}
function page(res: ServerResponse, status: number, titulo: string, body: string): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title></head><body><h1>${titulo}</h1>${body}</body></html>`);
}

export async function subirProvedorDeCobranca(options: { porta: number }): Promise<ProvedorDeCobrancaFalso> {
  let base = "";
  let lastVersion = VERSION_MINIMAL;
  let endpoint: EndpointOfDouble | null = null;
  let clock = 0;
  const calls: ChamadaRegistrada[] = [];
  const notices: AvisoEntregue[] = [];
  const failures: string[] = [];
  const customers = new Map<string, CustomerOfDouble>();
  const products = new Map<string, string>();
  const sessions = new Map<string, SessionOfDouble>();
  const signatures = new Map<string, AssinaturaDoDuble>();
  const invoices = new Map<string, InvoiceOfDouble>();
  const portals: Array<{ id: string; marca: string }> = [];
  const returnsOfPortal = new Map<string, string>();
  const asaas = criarDialetoAsaas(() => base);

  const createdIn = () => (clock = Math.max(clock + 1, nowS()));
  const itemOf = (a: AssinaturaDoDuble) => a.id.replace(/^sub_/, "si_");
  const objCustomer = (c: CustomerOfDouble) => ({
    id: c.id, object: "customer", email: c.email, name: c.name,
    metadata: c.organizacao ? { organization_id: c.organizacao } : {},
  });
  const objPortal = (c: { id: string; marca: string }) => ({
    id: c.id, object: "billing_portal.configuration", active: true, metadata: { cobranca_do_revendedor: c.marca },
  });
  const objSignature = (a: AssinaturaDoDuble) => ({
    id: a.id, object: "subscription", customer: a.customer, status: a.status, created: a.created,
    cancel_at_period_end: a.cancel_at_period_end, trial_end: a.trial_end, ended_at: a.ended_at, livemode: false,
    metadata: a.metadata,
    items: { object: "list", has_more: false, data: [{
      id: itemOf(a), object: "subscription_item", quantity: 1,
      current_period_start: a.current_period_start, current_period_end: a.current_period_end,
      price: { id: a.id.replace(/^sub_/, "price_"), object: "price", product: a.product, unit_amount: a.unit_amount,
        currency: "brl", recurring: { interval: a.interval, interval_count: 1 } },
    }] },
  });
  const objInvoice = (f: InvoiceOfDouble) => ({
    id: f.id, object: "invoice", customer: f.customer, status: f.status, currency: "brl",
    amount_due: f.amount_due, amount_paid: f.amount_paid, created: f.created, livemode: false,
    hosted_invoice_url: `${base}/fatura/${f.id}`, status_transitions: { paid_at: f.paid_at },
    parent: { type: "subscription_details", subscription_details: { subscription: f.subscription, metadata: {} } },
  });
  const objSession = (s: SessionOfDouble) => ({
    id: s.id, object: "checkout.session", mode: s.mode, status: s.status, payment_status: s.payment_status, customer: s.customer,
    client_reference_id: s.client_reference_id, subscription: s.subscription, livemode: false, metadata: s.metadata,
    url: s.status === "open" ? `${base}/checkout/${s.id}` : null, expires_at: s.expires_at,
  });
  const objEndpoint = (e: EndpointOfDouble, withSecret: boolean) => ({
    id: e.id, object: "webhook_endpoint", url: e.url, enabled_events: e.eventos, status: "enabled", livemode: false,
    metadata: { cobranca_do_revendedor: e.marca },
    ...(withSecret ? { secret: e.secret } : {}),
  });
  const list = (date: unknown[], url: string) => ({ object: "list", data: date, has_more: false, url });
  const ofCustomer = (customer: string) =>
    [...signatures.values()].filter((a) => a.customer === customer).sort((x, y) => y.created - x.created);
  const main = (customer: string) => ofCustomer(customer).find((a) => !TERMINAIS.has(a.status)) ?? null;

  async function send(type: string, object: unknown): Promise<void> {
    if (!endpoint) throw new Error(`aviso ${type} sem webhook registrado: o app ainda não conectou o provedor`);
    const event = { id: newId("evt"), object: "event", api_version: lastVersion, created: nowS(), livemode: false, type: type, data: { object: object } };
    const body = JSON.stringify(event);
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": assinarAviso(endpoint.secret, body, nowS()) },
      body: body,
    });
    notices.push({ eventoId: event.id, tipo: type, status: response.status });
    if (!response.ok) throw new Error(`o app respondeu ${response.status} ao aviso ${type}: ${(await response.text()).slice(0, 300)}`);
  }

  function newInvoice(a: AssinaturaDoDuble, value: number): InvoiceOfDouble {
    const f: InvoiceOfDouble = { id: newId("in"), customer: a.customer, subscription: a.id, status: "open", amount_due: value, amount_paid: 0, created: createdIn(), paid_at: null };
    invoices.set(f.id, f);
    return f;
  }

  async function payInvoice(f: InvoiceOfDouble): Promise<void> {
    const now = nowS();
    f.status = "paid";
    f.amount_paid = f.amount_due;
    f.paid_at = now;
    const a = signatures.get(f.subscription);
    if (a && !TERMINAIS.has(a.status)) {
      a.status = "active";
      a.trial_end = null;
      a.current_period_start = now;
      a.current_period_end = now + period(a.interval);
    }
    await send("invoice.paid", objInvoice(f));
    if (a) await send("customer.subscription.updated", objSignature(a));
  }

  async function concludeCheckout(s: SessionOfDouble): Promise<void> {
    if (s.status === "complete") return;
    if (s.mode === "payment") {
      s.status = "complete";
      s.payment_status = "paid";
      await send("checkout.session.completed", objSession(s));
      return;
    }
    const interval = s.interval;
    if (!interval) throw new Error("checkout de assinatura sem intervalo");
    const now = createdIn();
    const endOfTeste = s.trial_end !== null && s.trial_end > nowS() ? s.trial_end : null;
    const a: AssinaturaDoDuble = {
      id: newId("sub"), customer: s.customer, status: endOfTeste ? "trialing" : "active", created: now,
      cancel_at_period_end: false, trial_end: endOfTeste, ended_at: null, current_period_start: now,
      current_period_end: endOfTeste ?? now + period(interval), product: s.product, unit_amount: s.unit_amount,
      interval: interval, metadata: s.metadata, proration_behavior: null,
    };
    signatures.set(a.id, a);

    const f = newInvoice(a, endOfTeste ? 0 : s.unit_amount);
    f.status = "paid";
    f.amount_paid = f.amount_due;
    f.paid_at = nowS();
    s.status = "complete";
    s.subscription = a.id;
    await send("checkout.session.completed", objSession(s));
    await send("customer.subscription.created", objSignature(a));
    await send("invoice.paid", objInvoice(f));
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL, bruto: string): Promise<void> {
    const metodo = req.method ?? "GET";
    const cab = (name: string) => (typeof req.headers[name] === "string" ? (req.headers[name] as string) : null);
    const authorization = cab("authorization");
    const version = cab("stripe-version");
    const idempotency = cab("idempotency-key");
    const pairs = [...new URLSearchParams(bruto)];
    const body: Record<string, string> = Object.fromEntries(pairs);
    const query: Record<string, string> = Object.fromEntries(url.searchParams);
    const p = url.pathname;
    calls.push({ metodo, caminho: p, query, corpo: body, autorizacao: authorization, versao: version, idempotencia: idempotency });

    const key = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!/^(sk|rk)_test_[A-Za-z0-9_]{8,}$/.test(key)) return errorOfApi(res, 401, "Invalid API Key provided");
    if (Object.values(query).some((v) => /(sk|rk)_(test|live)_/.test(v))) return errorOfApi(res, 400, "chave de API em query string");
    if (!version || version.slice(0, 10) < VERSION_MINIMAL) return errorOfApi(res, 400, `Stripe-Version ausente ou anterior a ${VERSION_MINIMAL}`);
    if (metodo === "POST" && !idempotency) return errorOfApi(res, 400, "POST sem Idempotency-Key (spec §6.1)");
    lastVersion = version;

    if (metodo === "GET" && p === "/v1/customers") {
      return json(res, 200, list([...customers.values()].slice(0, Number(query.limit ?? "10")).map(objCustomer), p));
    }
    const customerUnico = /^\/v1\/customers\/(cus_[^/]+)$/.exec(p);
    if (metodo === "GET" && customerUnico) {
      const c = customers.get(customerUnico[1] ?? "");
      return c ? json(res, 200, objCustomer(c)) : errorOfApi(res, 404, `No such customer: ${customerUnico[1]}`, "resource_missing");
    }
    if (metodo === "GET" && p === "/v1/customers/search") {
      const org = /metadata\['organization_id'\]:'([0-9a-f-]{36})'/.exec(query.query ?? "")?.[1];
      const achados = [...customers.values()].filter((c) => org !== undefined && c.organizacao === org);
      return json(res, 200, { object: "search_result", data: achados.map(objCustomer), has_more: false, url: p });
    }
    if (metodo === "GET" && p === "/v1/webhook_endpoints") return json(res, 200, list(endpoint ? [objEndpoint(endpoint, false)] : [], p));
    if (metodo === "POST" && p === "/v1/webhook_endpoints") {
      const events = pairs.filter(([k]) => /^enabled_events\[\d*\]$/.test(k)).map(([, v]) => v);
      const destination = body.url ?? "";
      if (destination === "" || events.length === 0) return errorOfApi(res, 400, "url e enabled_events obrigatórios");
      if (events.includes("invoice.created")) return errorOfApi(res, 400, "invoice.created é proibido (spec §6.1)");
      endpoint = {
        id: newId("we"), url: destination, secret: `whsec_${randomBytes(24).toString("hex")}`, eventos: events,
        marca: body["metadata[cobranca_do_revendedor]"] ?? "",
      };
      return json(res, 200, objEndpoint(endpoint, true));
    }
    let find = /^\/v1\/webhook_endpoints\/([^/]+)$/.exec(p);
    if (metodo === "DELETE" && find) {
      if (endpoint?.id === find[1]) endpoint = null;
      return json(res, 200, { id: find[1], object: "webhook_endpoint", deleted: true });
    }
    if (metodo === "GET" && p === "/v1/billing_portal/configurations") return json(res, 200, list(portals.map(objPortal), p));
    if (metodo === "POST" && (p === "/v1/billing_portal/configurations" || p.startsWith("/v1/billing_portal/configurations/"))) {
      if (body["features[subscription_update][enabled]"] === "true") return errorOfApi(res, 400, "o portal não troca de plano (spec §5)");
      const existing = p.split("/")[4];
      const current = portals.find((c) => c.id === existing);
      if (existing !== undefined && current === undefined) return errorOfApi(res, 404, `No such configuration: ${existing}`, "resource_missing");
      const configuration = current ?? { id: newId("bpc"), marca: body["metadata[cobranca_do_revendedor]"] ?? "" };
      if (current === undefined) portals.push(configuration);
      return json(res, 200, objPortal(configuration));
    }
    if (metodo === "POST" && p === "/v1/customers") {
      const c: CustomerOfDouble = { id: newId("cus"), email: body.email ?? "", name: body.name ?? "", organizacao: body["metadata[organization_id]"] ?? null };
      customers.set(c.id, c);
      return json(res, 200, objCustomer(c));
    }
    if (metodo === "POST" && p === "/v1/products") {
      const idOfProduct = body.id ?? newId("prod");
      if (products.has(idOfProduct)) return errorOfApi(res, 400, `Product already exists: ${idOfProduct}`, "resource_already_exists");
      products.set(idOfProduct, body.name ?? idOfProduct);
      return json(res, 200, { id: idOfProduct, object: "product", name: products.get(idOfProduct) });
    }
    find = /^\/v1\/products\/([^/]+)$/.exec(p);
    if (metodo === "POST" && find) {
      const idOfProduct = find[1] ?? "";
      if (!products.has(idOfProduct)) return errorOfApi(res, 404, `No such product: ${idOfProduct}`, "resource_missing");
      products.set(idOfProduct, body.name ?? products.get(idOfProduct) ?? idOfProduct);
      return json(res, 200, { id: idOfProduct, object: "product", name: products.get(idOfProduct), active: body.active !== "false" });
    }
    if (metodo === "POST" && p === "/v1/checkout/sessions") {
      const customer = body.customer ?? "";
      const value = Number(body["line_items[0][price_data][unit_amount]"]);
      const interval = body["line_items[0][price_data][recurring][interval]"];
      const product = body["line_items[0][price_data][product]"] ?? "";
      const success = body.success_url ?? "";
      const cancels = body.cancel_url ?? "";
      const modo = body.mode;
      const recurrenceValidates = modo === "subscription"
        ? interval === "month" || interval === "year"
        : modo === "payment" && interval === undefined;
      if ((modo !== "subscription" && modo !== "payment") || !customers.has(customer) || body["line_items[0][price_data][currency]"] !== "brl"

        || !Number.isInteger(value) || value < 500 || !recurrenceValidates
        || !products.has(product) || success === "" || cancels === "") {
        return errorOfApi(res, 400, "sessão fora do contrato (mode, customer, price_data brl ≥ 500, recurring para assinatura, product, success_url, cancel_url)");
      }
      const end = body["subscription_data[trial_end]"];
      const endOfTeste = end === undefined ? null : Number(end);
      if (modo === "subscription" && endOfTeste !== null && endOfTeste - nowS() < 48 * 3600) return errorOfApi(res, 400, "trial_end com menos de 48 h");
      const prefix = modo === "subscription" ? "subscription_data[metadata][" : "metadata[";
      const metadata = Object.fromEntries(pairs.filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length, -1), v]));
      const s: SessionOfDouble = {
        id: newId("cs"), customer: customer, client_reference_id: body.client_reference_id ?? null, success_url: success,
        cancel_url: cancels, product: product, unit_amount: value,
        interval: modo === "subscription" ? interval as Interval : null,
        trial_end: modo === "subscription" ? endOfTeste : null, metadata, mode: modo,
        payment_status: modo === "payment" ? "unpaid" : null,
        status: "open", subscription: null, expires_at: nowS() + DAY_IN_S,
      };
      sessions.set(s.id, s);
      return json(res, 200, objSession(s));
    }
    const checkoutSession = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(p);
    if (metodo === "GET" && checkoutSession) {
      const session = sessions.get(checkoutSession[1] ?? "");
      return session ? json(res, 200, objSession(session)) : errorOfApi(res, 404, "No such checkout session", "resource_missing");
    }
    if (metodo === "GET" && p === "/v1/subscriptions") {
      const status = query.status ?? "active";
      const all = ofCustomer(query.customer ?? "");
      const filtradas = status === "all" ? all : all.filter((a) => a.status === status);
      return json(res, 200, list(filtradas.slice(0, Number(query.limit ?? "10")).map(objSignature), p));
    }
    find = /^\/v1\/subscriptions\/([^/]+)$/.exec(p);
    if (find) {
      const a = signatures.get(find[1] ?? "");
      if (!a) return errorOfApi(res, 404, `No such subscription: ${find[1]}`, "resource_missing");
      if (metodo === "GET") return json(res, 200, objSignature(a));
      if (body.cancel_at_period_end !== undefined) a.cancel_at_period_end = body.cancel_at_period_end === "true";
      const newValue = body["items[0][price_data][unit_amount]"];
      if (newValue !== undefined) {
        if (body["items[0][id]"] !== itemOf(a)) return errorOfApi(res, 400, "items[0][id] não é o item desta assinatura");
        a.unit_amount = Number(newValue);
        a.product = body["items[0][price_data][product]"] ?? a.product;
        a.proration_behavior = body.proration_behavior ?? null;
      }
      await send("customer.subscription.updated", objSignature(a));
      return json(res, 200, objSignature(a));
    }
    if (metodo === "GET" && p === "/v1/invoices") {
      const date = [...invoices.values()]
        .filter((f) => (!query.customer || f.customer === query.customer)
          && (!query.subscription || f.subscription === query.subscription)
          && (!query.status || f.status === query.status))
        .sort((x, y) => y.created - x.created);
      return json(res, 200, list(date.slice(0, Number(query.limit ?? "10")).map(objInvoice), p));
    }
    if (metodo === "POST" && p === "/v1/billing_portal/sessions") {
      const customer = body.customer ?? "";
      if (!customers.has(customer)) return errorOfApi(res, 404, `No such customer: ${customer}`, "resource_missing");
      returnsOfPortal.set(customer, body.return_url ?? "");
      return json(res, 200, { id: newId("bps"), object: "billing_portal.session", customer: customer, url: `${base}/portal/${customer}`, return_url: body.return_url ?? null });
    }
    return errorOfApi(res, 404, `rota não implementada no dublê: ${metodo} ${p}`);
  }

  async function pages(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const post = req.method === "POST";
    let find = /^\/checkout\/([^/]+)(\/pagar)?$/.exec(url.pathname);
    if (find) {
      const s = sessions.get(find[1] ?? "");
      if (!s) return page(res, 404, "Checkout não encontrado", "<p>Sessão desconhecida.</p>");
      if (post && find[2]) {
        await concludeCheckout(s);
        res.writeHead(303, { location: s.success_url.replace("{CHECKOUT_SESSION_ID}", s.id) });
        return void res.end();
      }
      return page(res, 200, "Checkout de teste",
        `<p>${escapar(products.get(s.product) ?? s.product)}</p><p>${reais(s.unit_amount)} ${s.mode === "payment" ? "(pagamento único)" : `por ${s.interval === "year" ? "ano" : "mês"}`}</p>`
        + `<form method="post" action="/checkout/${s.id}/pagar"><button type="submit">Pagar com cartão de teste</button></form>`
        + `<p><a href="${escapar(s.cancel_url)}">Voltar sem pagar</a></p>`);
    }
    find = /^\/fatura\/([^/]+)(\/pagar)?$/.exec(url.pathname);
    if (find) {
      const f = invoices.get(find[1] ?? "");
      if (!f) return page(res, 404, "Fatura não encontrada", "<p>Fatura desconhecida.</p>");
      if (post && find[2]) {
        if (f.status === "open") await payInvoice(f);
        res.writeHead(303, { location: `/fatura/${f.id}` });
        return void res.end();
      }
      return page(res, 200, "Fatura de teste", f.status === "paid"
        ? `<p>${reais(f.amount_paid)}</p><p>Fatura paga</p>`
        : `<p>${reais(f.amount_due)}</p><form method="post" action="/fatura/${f.id}/pagar"><button type="submit">Pagar fatura</button></form>`);
    }
    find = /^\/portal\/([^/]+)$/.exec(url.pathname);
    if (find) {
      const returns = returnsOfPortal.get(find[1] ?? "") ?? "";
      return page(res, 200, "Portal de teste", `<p>Trocar cartão e ver faturas.</p>${returns ? `<p><a href="${escapar(returns)}">Voltar ao sistema</a></p>` : ""}`);
    }
    return page(res, 404, "Não encontrado", "<p>Rota desconhecida do dublê.</p>");
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", base);
      const bruto = await readBody(req);
      if (url.pathname.startsWith("/v1/")) return api(req, res, url, bruto);
      if (url.pathname.startsWith("/v3/")) return asaas.api(req, res, url, bruto);
      if (url.pathname.startsWith("/i/")) return asaas.pagina(req, res, url);
      return pages(req, res, url);
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(message);
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(`dublê do provedor de cobrança: ${message}`);
    });
  });
  await new Promise<void>((ok, failed) => {
    server.once("error", failed);
    server.listen(options.porta, "127.0.0.1", () => ok());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    get base() { return base; },
    chamadas: calls,
    avisos: notices,
    falhas: failures,
    asaas: asaas.controle,
    urlDoWebhook: () => endpoint?.url ?? null,
    segredoDoWebhook: () => endpoint?.secret ?? null,
    clienteDaOrg: (orgId) => [...customers.values()].find((c) => c.organizacao === orgId)?.id ?? null,
    assinaturaPrincipal: main,
    async cobrarAgora(customer) {
      const a = main(customer);
      if (!a) throw new Error(`cliente ${customer} sem assinatura viva no dublê`);
      await payInvoice(newInvoice(a, a.unit_amount));
    },
    async atrasar(customer) {
      const a = main(customer);
      if (!a) throw new Error(`cliente ${customer} sem assinatura viva no dublê`);
      a.status = "past_due";
      const f = newInvoice(a, a.unit_amount);
      await send("invoice.payment_failed", objInvoice(f));
      await send("customer.subscription.updated", objSignature(a));
      return `${base}/fatura/${f.id}`;
    },
    async enviarAvisoForjado(customer) {
      if (!endpoint) throw new Error("sem webhook registrado");
      const body = JSON.stringify({ id: newId("evt"), object: "event", type: "invoice.paid", created: nowS(), livemode: false,
        data: { object: { object: "invoice", customer: customer, status: "paid", amount_paid: 1 } } });
      const r = await fetch(endpoint.url, { method: "POST", body: body,
        headers: { "content-type": "application/json", "stripe-signature": assinarAviso(`whsec_${randomBytes(24).toString("hex")}`, body, nowS()) } });
      return r.status;
    },
    fechar: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
