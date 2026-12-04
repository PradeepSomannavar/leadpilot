
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import type { Moeda } from "@/lib/cobranca/vocabulario";
import { logger } from "@/lib/logger";

import {
  ErroDoProvedor,
  type AdaptadorDeCobranca,
  type Modo,
  type PlanoParaProvedor,
  type SinalDoWebhook,
  type Situacao,
  type WebhookPreparado,
} from "./contrato";

export const STRIPE_API_BASE = "https://api.stripe.com/v1";

export const STRIPE_VERSION = "2026-08-26.dahlia";

export function marcaDaInstalacao(urlOfApp: string): string {
  const source = URL.canParse(urlOfApp) ? new URL(urlOfApp).origin : urlOfApp.trim().toLowerCase();
  return createHash("sha256").update(source).digest("hex").slice(0, 16);
}

const ATTEMPTS = 3;
const WAIT_MAXIMUM_MS = 5_000;
const TIME_LIMIT_MS = 20_000;
const CODES_OF_LOCK = new Set(["lock_timeout", "idempotency_key_in_use"]);
const PREFIX_OF_KEY = /^(?:sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/;
const HOSTS_OF_LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface DependenciasDaStripe {
  lerChave: () => Promise<string | null>;
  fetch?: typeof fetch;
  baseUrl?: string;
  esperar?: (ms: number) => Promise<void>;
  agora?: () => Date;
  novaChaveDeIdempotencia?: () => string;
  marca: string;
}

export const EVENTOS_DO_WEBHOOK_STRIPE = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

export function modoDaChaveStripe(key: string): Modo | null {
  const m = PREFIX_OF_KEY.exec(key);
  if (!m) return null;
  return m[1] === "live" ? "producao" : "teste";
}

function baseAccepts(base: string): boolean {
  if (base === STRIPE_API_BASE) return true;
  if (!URL.canParse(base)) return false;
  const u = new URL(base);
  return (u.protocol === "http:" || u.protocol === "https:") && HOSTS_OF_LOOPBACK.has(u.hostname);
}

export function emFormulario(dataLocal: Record<string, unknown>): string {
  const params = new URLSearchParams();
  const by = (keyLocal: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, i) => by(`${keyLocal}[${i}]`, item));
      return;
    }
    if (typeof value === "object") {
      for (const [k, v] of Object.entries(value)) by(`${keyLocal}[${k}]`, v);
      return;
    }
    params.append(keyLocal, String(value));
  };
  for (const [k, v] of Object.entries(dataLocal)) by(k, v);
  return params.toString();
}

const bodyOfError = z.object({ error: z.object({ code: z.string().optional(), type: z.string().optional() }) });

export function erroDaStripe(status: number, bodyLocal: unknown): ErroDoProvedor {
  const read = bodyOfError.safeParse(bodyLocal);
  const codeLocal = read.success ? read.data.error.code : undefined;
  const typeLocal = read.success ? read.data.error.type : undefined;
  if (status === 401) return new ErroDoProvedor(401, codeLocal ?? "chave_invalida", false, true);
  if (status === 403) return new ErroDoProvedor(403, codeLocal ?? "sem_permissao", false, true);
  if (status === 429) return new ErroDoProvedor(429, codeLocal ?? "rate_limit", true);
  if (status === 409) return new ErroDoProvedor(409, codeLocal ?? "conflito", CODES_OF_LOCK.has(codeLocal ?? ""));
  if (status >= 500) return new ErroDoProvedor(status, codeLocal ?? "provedor_fora", true);
  return new ErroDoProvedor(status, codeLocal ?? typeLocal ?? "recusado", false);
}

function wait(attempt: number, retryAfter: string | null): number {
  const requested = retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 500 * 2 ** (attempt - 1);
  return Math.min(requested, WAIT_MAXIMUM_MS);
}

function readLocal<T>(schema: z.ZodType<T>, dataLocal2: unknown): T {
  const readLocal2 = schema.safeParse(dataLocal2);
  if (!readLocal2.success) throw new ErroDoProvedor(200, "resposta_invalida", false);
  return readLocal2.data;
}

const listAny = z.object({ object: z.literal("list") });
const withId = z.object({ id: z.string().min(1) });
const listOfIds = z.object({ data: z.array(withId) });
const sessionOfCheckout = z.object({ id: z.string().min(1), url: z.string(), expires_at: z.number().int() });
const UUID = z.string().uuid();
const TEST_MINIMUM_MS = 48 * 3600 * 1000;
const MARGIN_OF_TEST_MS = 10 * 60 * 1000;

const TERMINAL = new Set(["canceled", "incomplete_expired"]);
const WITH_PAYMENT = new Set(["active", "past_due", "unpaid", "paused"]);
const IN_DELAY = new Set(["past_due", "unpaid", "paused"]);

const subscriptionOfStripe = z.object({
  id: z.string(),
  status: z.string(),
  created: z.number(),
  cancel_at_period_end: z.boolean(),
  cancel_at: z.number().nullish(),
  ended_at: z.number().nullish(),
  trial_end: z.number().nullish(),
  items: z.object({
    data: z.array(
      z.object({ id: z.string(), current_period_start: z.number().nullish(), current_period_end: z.number(), price: z.object({ unit_amount: z.number().nullish() }).nullish() }),
    ),
  }),
});
type SubscriptionOfStripe = z.infer<typeof subscriptionOfStripe>;

const invoiceOfStripe = z.object({
  id: z.string(),
  created: z.number(),
  amount_paid: z.number(),
  hosted_invoice_url: z.string().nullish(),
  status_transitions: z.object({ paid_at: z.number().nullish() }),
  parent: z.object({ subscription_details: z.object({ subscription: z.string() }).nullish() }).nullish(),
});
type InvoiceOfStripe = z.infer<typeof invoiceOfStripe>;

const listOf = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item) });
const inData = (seconds: number) => new Date(seconds * 1000);

const marked = z.object({ id: z.string(), url: z.string().optional(), metadata: z.record(z.string(), z.string()).nullish() });
const endpointCreated = z.object({ id: z.string(), secret: z.string().startsWith("whsec_") });

const FEATURES_OF_PORTAL = {
  payment_method_update: { enabled: true },
  invoice_history: { enabled: true },
  subscription_cancel: { enabled: true, mode: "at_period_end" },
  subscription_update: { enabled: false },
  customer_update: { enabled: false },
};

function paidSubscriptionClosed(paidItems: InvoiceOfStripe[], subscriptions: SubscriptionOfStripe[]): boolean {
  const last = [...paidItems].sort((a, b) => (b.status_transitions.paid_at ?? 0) - (a.status_transitions.paid_at ?? 0))[0];
  const paidIn = last?.status_transitions.paid_at ?? null;
  const owner = subscriptions.find((s) => s.id === last?.parent?.subscription_details?.subscription);
  const end = owner?.ended_at ?? null;
  return owner !== undefined && TERMINAL.has(owner.status) && paidIn !== null && end !== null && paidIn > end;
}

function languageOfCheckout(currencyLocal: Moeda): "pt-BR" | "auto" {
  return currencyLocal === "BRL" ? "pt-BR" : "auto";
}

function priceRecurring(plan: PlanoParaProvedor, productLocal: string) {
  return {
    currency: plan.moeda.toLowerCase(),
    unit_amount: plan.precoCents,
    recurring: { interval: plan.intervalo === "ano" ? "year" : "month" },
    product: productLocal,
  };
}

export const TOLERANCIA_DO_WEBHOOK_S = 300;

const eventOfStripe = z.object({
  id: z.string().startsWith("evt_"),
  type: z.string().min(1),
  data: z.object({
    object: z.object({ customer: z.union([z.string(), z.object({ id: z.string() })]).nullish() }),
  }),
});

/**
 * `Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>]` = HMAC-SHA256(segredo,
 * `${t}.${corpoCru}`).
 */
export function verificarWebhookStripe(
  bodyRaw: string,
  headers: Headers,
  secretLocal: string,
  now: Date,
): SinalDoWebhook | null {
  const header = headers.get("stripe-signature");
  if (!header || !secretLocal) return null;
  let t: number | null = null;
  const subscriptionsLocal: Buffer[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const nameLocal = part.slice(0, i).trim();
    const valueLocal = part.slice(i + 1).trim();
    if (nameLocal === "t" && /^\d{1,12}$/.test(valueLocal)) t = Number(valueLocal);
    else if (nameLocal === "v1" && /^[0-9a-f]{64}$/.test(valueLocal)) subscriptionsLocal.push(Buffer.from(valueLocal, "hex"));
  }
  if (t === null || subscriptionsLocal.length === 0) return null;
  if (!(Math.abs(now.getTime() / 1000 - t) <= TOLERANCIA_DO_WEBHOOK_S)) return null;
  const expected = createHmac("sha256", secretLocal).update(`${t}.${bodyRaw}`, "utf8").digest();
  if (!subscriptionsLocal.map((a) => timingSafeEqual(a, expected)).includes(true)) return null;
  return readEvent(bodyRaw);
}

function readEvent(bodyRawLocal: string): SinalDoWebhook | null {
  let json: unknown;
  try {
    json = JSON.parse(bodyRawLocal);
  } catch {
    return null;
  }
  const event = eventOfStripe.safeParse(json);
  if (!event.success) return null;
  const customerLocal = event.data.data.object.customer;
  return {
    eventoId: event.data.id,
    tipo: event.data.type,
    clienteRef: typeof customerLocal === "string" ? customerLocal : (customerLocal?.id ?? null),
  };
}

export function criarAdaptadorStripe(dep: DependenciasDaStripe): AdaptadorDeCobranca {
  const base = dep.baseUrl ?? STRIPE_API_BASE;
  if (!baseAccepts(base)) throw new Error("Stripe API base refused: only the official one or loopback");
  const search = dep.fetch ?? fetch;
  const waitLocal = dep.esperar ?? ((ms: number) => new Promise<void>((ready) => setTimeout(ready, ms)));
  const newKey = dep.novaChaveDeIdempotencia ?? randomUUID;
  const nowLocal = dep.agora ?? (() => new Date());

  async function keyUsable(): Promise<string> {
    const keyLocal2 = await dep.lerChave();
    const modeLocal = keyLocal2 === null ? null : modoDaChaveStripe(keyLocal2);
    if (keyLocal2 === null || modeLocal === null) throw new ErroDoProvedor(null, "sem_chave", false, true);
    if (modeLocal === "producao" && base !== STRIPE_API_BASE) {
      throw new ErroDoProvedor(null, "chave_real_fora_da_stripe", false, true);
    }
    return keyLocal2;
  }

  async function call(
    methodLocal: "GET" | "POST" | "DELETE",
    path: string,
    bodyLocal2?: Record<string, unknown>,
    keyOfIdempotency?: string,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${await keyUsable()}`,
      "stripe-version": STRIPE_VERSION,
    };
    let body: string | undefined;
    if (methodLocal === "POST") {
      headers["content-type"] = "application/x-www-form-urlencoded";
      headers["idempotency-key"] = keyOfIdempotency ?? newKey();
      body = emFormulario(bodyLocal2 ?? {});
    }
    for (let attemptLocal = 1; ; attemptLocal += 1) {
      let errorLocal: ErroDoProvedor;
      let requestOfStripe: string | null = null;
      let retryAfter: string | null = null;
      try {
        const r = await search(`${base}${path}`, {
          method: methodLocal,
          headers,
          body,
          cache: "no-store",
          signal: AbortSignal.timeout(TIME_LIMIT_MS),
        });
        if (r.ok) {
          return await r.json().catch(() => {
            throw new ErroDoProvedor(r.status, "resposta_invalida", false);
          });
        }
        errorLocal = erroDaStripe(r.status, await r.json().catch(() => null));
        requestOfStripe = r.headers.get("stripe-should-retry");
        retryAfter = r.headers.get("retry-after");
      } catch (e) {
        if (e instanceof ErroDoProvedor) throw e;
        errorLocal = new ErroDoProvedor(null, "sem_resposta", true);
      }
      const repeat =
        attemptLocal < ATTEMPTS && (requestOfStripe === "true" || (requestOfStripe !== "false" && errorLocal.transitorio));
      if (!repeat) throw errorLocal;
      logger.warn("cobranca.stripe.nova_tentativa", { status: errorLocal.status, codigo: errorLocal.codigo, tentativa: attemptLocal });
      await waitLocal(wait(attemptLocal, retryAfter));
    }
  }

  async function testKey(options?: { modoExigido?: Modo }): ReturnType<AdaptadorDeCobranca["testarChave"]> {
    const keyLocal3 = await dep.lerChave();
    const modeLocal2 = keyLocal3 === null ? null : modoDaChaveStripe(keyLocal3);
    if (modeLocal2 === null) return { ok: false, motivo: "chave_invalida" };
    const otherMode = options?.modoExigido !== undefined && options.modoExigido !== modeLocal2;
    if (otherMode || (modeLocal2 === "producao" && base !== STRIPE_API_BASE)) {
      return { ok: false, motivo: "modo_divergente", modo: modeLocal2 };
    }
    try {
      readLocal(listAny, await call("GET", "/customers?limit=1"));
      return { ok: true, modo: modeLocal2 };
    } catch (e) {
      if (!(e instanceof ErroDoProvedor)) throw e;
      if (e.status === 401) return { ok: false, motivo: "chave_invalida" };
      if (e.status === 403) return { ok: false, motivo: "sem_permissao" };
      return { ok: false, motivo: "provedor_fora" };
    }
  }

  function linkSafe(u: string | null | undefined): string | null {
    if (!u || !URL.canParse(u)) return null;
    const schemaLocal = new URL(u).protocol;
    if (schemaLocal === "https:" || (schemaLocal === "http:" && base !== STRIPE_API_BASE)) return u;
    logger.warn("cobranca.link_invalido", { esquema: schemaLocal });
    return null;
  }

  async function ensureProduct(planLocal: PlanoParaProvedor): Promise<string> {
    const id = `dc_plano_${UUID.parse(planLocal.id)}`;
    try {
      await call("POST", "/products", { id, name: planLocal.nome, metadata: { plano_id: planLocal.id } });
    } catch (e) {
      if (!(e instanceof ErroDoProvedor) || e.codigo !== "resource_already_exists") throw e;
      await call("POST", `/products/${id}`, { name: planLocal.nome, active: true });
    }
    return id;
  }

  async function ensureCustomer(org: Parameters<AdaptadorDeCobranca["garantirCliente"]>[0]): Promise<string> {
    const orgId = UUID.parse(org.id);
    const queryLocal = new URLSearchParams({ query: `metadata['organization_id']:'${orgId}'`, limit: "1" });
    const found = readLocal(listOfIds, await call("GET", `/customers/search?${queryLocal}`)).data[0];
    if (found) return found.id;
    return readLocal(
      withId,
      await call("POST", "/customers", { email: org.email, name: org.nome, metadata: { organization_id: orgId } }, `cliente:${orgId}`),
    ).id;
  }

  async function startSubscription(
    p: Parameters<AdaptadorDeCobranca["iniciarAssinatura"]>[0],
  ): ReturnType<AdaptadorDeCobranca["iniciarAssinatura"]> {
    const orgId = UUID.parse(p.orgId);
    const productLocal2 = await ensureProduct(p.plano);
    const trialEnd =
      p.trialAte !== null && p.trialAte.getTime() - nowLocal().getTime() >= TEST_MINIMUM_MS + MARGIN_OF_TEST_MS
        ? Math.floor(p.trialAte.getTime() / 1000)
        : undefined;
    const successLocal = new URL(p.urlDeVolta);
    successLocal.searchParams.set("voltou", "1");
    const metadataLocal = { organization_id: orgId, plano_id: p.plano.id };
    const session = readLocal(
      sessionOfCheckout,
      await call(
        "POST",
        "/checkout/sessions",
        {
          mode: "subscription",
          customer: p.clienteRef,
          client_reference_id: orgId,
          line_items: [{ price_data: priceRecurring(p.plano, productLocal2), quantity: 1 }],
          subscription_data: { metadata: metadataLocal, trial_end: trialEnd },
          metadata: metadataLocal,
          success_url: successLocal.toString(),
          cancel_url: p.urlDeVolta,
          locale: languageOfCheckout(p.plano.moeda),
        },
        `${p.chaveIdempotencia}:checkout`,
      ),
    );
    const url = linkSafe(session.url);
    if (url === null) throw new ErroDoProvedor(200, "resposta_invalida", false);
    return { url, expiraEm: new Date(session.expires_at * 1000), assinaturaRef: null, sessaoId: session.id };
  }

  async function startAdjustmentProportional(p: Parameters<AdaptadorDeCobranca["iniciarAjusteProporcional"]>[0]) {
    const orgId = UUID.parse(p.orgId);
    const productLocal3 = await ensureProduct(p.plano);
    const successLocal2 = new URL(p.urlDeVolta);
    successLocal2.searchParams.set("voltou", "1");
    const sessionLocal = readLocal(
      sessionOfCheckout,
      await call("POST", "/checkout/sessions", {
        mode: "payment",
        customer: p.clienteRef,
        client_reference_id: orgId,
        line_items: [{ price_data: { currency: p.plano.moeda.toLowerCase(), unit_amount: p.valorCents, product: productLocal3 }, quantity: 1 }],
        metadata: { organization_id: orgId, plano_id: p.plano.id, tipo: "ajuste_proporcional" },
        success_url: successLocal2.toString(),
        cancel_url: p.urlDeVolta,
        locale: languageOfCheckout(p.plano.moeda),
      },
      `ajuste:${orgId}:${p.chaveIdempotencia}`),
    );
    const url = linkSafe(sessionLocal.url);
    if (url === null) throw new ErroDoProvedor(200, "resposta_invalida", false);
    return { pagamentoRef: sessionLocal.id, url };
  }

  async function readPaymentProportional(paymentRef: string): Promise<"pendente" | "pago" | "encerrado"> {
    const sessionLocal2 = readLocal(
      z.object({
        status: z.string(),
        payment_status: z.string(),
        payment_intent: z.object({ status: z.string() }).nullish(),
      }),
      await call("GET", `/checkout/sessions/${encodeURIComponent(paymentRef)}?expand[]=payment_intent`),
    );
    if (sessionLocal2.payment_status === "paid") return "pago";
    if (sessionLocal2.status === "open") return "pendente";
    const intent = sessionLocal2.payment_intent?.status;
    return sessionLocal2.status === "complete" && (intent === "processing" || intent === "requires_action") ? "pendente" : "encerrado";
  }

  async function expireSession(sessionId: string): Promise<void> {
    if (!sessionId.startsWith("cs_")) throw new ErroDoProvedor(422, "sessao_de_outro_provedor", false);
    try {
      await call("POST", `/checkout/sessions/${encodeURIComponent(sessionId)}/expire`);
    } catch (e) {
      if (e instanceof ErroDoProvedor && (e.status === 404 || e.codigo === "resource_missing")) return;
      throw e;
    }
  }

  async function readStatus(p: { clienteRef: string }): Promise<Situacao> {
    const customerLocal2 = encodeURIComponent(p.clienteRef);
    const [subscriptionsLocal2, paidItemsLocal] = await Promise.all([
      call("GET", `/subscriptions?customer=${customerLocal2}&status=all&limit=10`).then((d) => readLocal(listOf(subscriptionOfStripe), d).data),
      call("GET", `/invoices?customer=${customerLocal2}&status=paid&limit=10`).then((d) =>
        readLocal(listOf(invoiceOfStripe), d).data.filter((f) => f.amount_paid > 0),
      ),
    ]);
    const recent = [...subscriptionsLocal2].sort((a, b) => b.created - a.created);
    const liveItems = recent.filter((s) => !TERMINAL.has(s.status));
    const primary = liveItems[0] ?? null;
    const reference = primary ?? recent[0] ?? null;
    const invoicesOfPrimary = async (status: "open" | "uncollectible") =>
      primary
        ? readLocal(
            listOf(invoiceOfStripe),
            await call("GET", `/invoices?subscription=${encodeURIComponent(primary.id)}&status=${status}&limit=10`),
          ).data.sort((a, b) => a.created - b.created)
        : [];
    const inDelay = primary !== null && IN_DELAY.has(primary.status);
    let link = linkSafe((await invoicesOfPrimary("open"))[0]?.hosted_invoice_url);
    if (link === null && inDelay) link = linkSafe((await invoicesOfPrimary("uncollectible"))[0]?.hosted_invoice_url);
    const exists = primary !== null && WITH_PAYMENT.has(primary.status);
    const endOfTest = primary?.status === "trialing" ? (primary.trial_end ?? null) : null;
    const endOfItem = primary?.items.data[0]?.current_period_end ?? null;
    const cancelsInEnd = primary !== null && (primary.cancel_at_period_end || (primary.cancel_at ?? null) !== null);
    const endOfPeriod = exists ? endOfItem : endOfTest;
    return {
      assinaturaRef: reference?.id ?? null,
      existe: exists,
      assinaturasVivas: liveItems.length,
      cancelada: recent.length > 0 && primary === null,
      cancelaNoFim: cancelsInEnd,
      emAtraso: inDelay,
      vencidaDesde: null,
      proximoVencimento: endOfPeriod === null ? null : inData(endOfPeriod),
      periodoPagoDesde: exists && primary?.items.data[0]?.current_period_start ? inData(primary.items.data[0].current_period_start) : null,
      jaPagou: paidItemsLocal.length > 0,
      emTesteNoProvedorAte: endOfTest === null ? null : inData(endOfTest),
      pagamentoSemAssinaturaViva: paidSubscriptionClosed(paidItemsLocal, recent),
      linkDePagamento: link,
      precoCents: primary?.items.data[0]?.price?.unit_amount ?? null,
      statusBruto: primary
        ? `${primary.status}${cancelsInEnd ? ":cancela_no_fim" : ""}`
        : reference
          ? `${reference.status}:encerrada`
          : "sem_assinatura",
    };
  }

  async function switchPlan(p: { assinaturaRef: string; plano: PlanoParaProvedor }): Promise<void> {
    const pathLocal = `/subscriptions/${encodeURIComponent(p.assinaturaRef)}`;
    const item = readLocal(subscriptionOfStripe, await call("GET", pathLocal)).items.data[0];
    if (!item) throw new ErroDoProvedor(null, "assinatura_sem_item", false);
    const productLocal4 = await ensureProduct(p.plano);
    await call("POST", pathLocal, {
      items: [{ id: item.id, price_data: priceRecurring(p.plano, productLocal4) }],
      proration_behavior: "none",
      metadata: { plano_id: p.plano.id },
    });
  }

  async function cancelInEnd(subscriptionRef: string): Promise<void> {
    await call("POST", `/subscriptions/${encodeURIComponent(subscriptionRef)}`, { cancel_at_period_end: true });
  }

  const metadataOfBrand = { cobranca_do_revendedor: dep.marca };
  const isOur = (m: Record<string, string> | null | undefined) => m?.cobranca_do_revendedor === dep.marca;

  async function customerExists(customerRef: string): Promise<boolean> {
    try {
      readLocal(withId, await call("GET", `/customers/${encodeURIComponent(customerRef)}`));
      return true;
    } catch (e) {
      if (e instanceof ErroDoProvedor && e.status === 404) return false;
      throw e;
    }
  }

  async function removeWebhooks(url: string, except?: string): Promise<number> {
    const our = readLocal(listOf(marked), await call("GET", "/webhook_endpoints?limit=100")).data.filter(
      (e) => e.id !== except && (e.url === url || isOur(e.metadata)),
    );
    for (const e of our) await deleteEndpoint(e.id);
    return our.length;
  }

  async function deleteEndpoint(id: string): Promise<void> {
    try {
      await call("DELETE", `/webhook_endpoints/${encodeURIComponent(id)}`);
    } catch (e) {
      if (!(e instanceof ErroDoProvedor && e.status === 404)) throw e;
    }
  }

  async function portal(reapply: boolean): Promise<string> {
    const existing = readLocal(listOf(marked), await call("GET", "/billing_portal/configurations?active=true&limit=100")).data;
    const ourLocal = existing.find((c) => isOur(c.metadata));
    if (ourLocal && !reapply) return ourLocal.id;
    const pathLocal2 = ourLocal ? `/billing_portal/configurations/${encodeURIComponent(ourLocal.id)}` : "/billing_portal/configurations";
    return readLocal(withId, await call("POST", pathLocal2, { features: FEATURES_OF_PORTAL, metadata: metadataOfBrand })).id;
  }

  async function prepareWebhook(url: string): Promise<WebhookPreparado> {
    await portal(true);
    const createdLocal = readLocal(
      endpointCreated,
      await call("POST", "/webhook_endpoints", {
        url,
        enabled_events: [...EVENTOS_DO_WEBHOOK_STRIPE],
        api_version: STRIPE_VERSION,
        description: "Reseller billing",
        metadata: metadataOfBrand,
      }),
    );
    return {
      segredo: createdLocal.secret,
      confirmar: async () => {
        await removeWebhooks(url, createdLocal.id);
      },
      desfazer: async () => {
        await deleteEndpoint(createdLocal.id);
      },
    };
  }

  async function urlOfManage(p: { clienteRef: string; urlDeVolta: string }): Promise<string> {
    const configurationLocal = await portal(false);
    const sessionLocal3 = readLocal(
      z.object({ url: z.string() }),
      await call("POST", "/billing_portal/sessions", { customer: p.clienteRef, return_url: p.urlDeVolta, configuration: configurationLocal }),
    );
    const url = linkSafe(sessionLocal3.url);
    if (url === null) throw new ErroDoProvedor(200, "resposta_invalida", false);
    return url;
  }

  return {
    id: "stripe",
    testarChave: testKey,
    verificarWebhook: verificarWebhookStripe,
    garantirCliente: ensureCustomer,
    iniciarAssinatura: startSubscription,
    iniciarAjusteProporcional: startAdjustmentProportional,
    lerPagamentoProporcional: readPaymentProportional,
    expirarSessao: expireSession,
    lerSituacao: readStatus,
    trocarPlano: switchPlan,
    cancelarNoFim: cancelInEnd,
    prepararWebhook: prepareWebhook,
    removerWebhooks: removeWebhooks,
    clienteExiste: customerExists,
    urlDeGerenciar: urlOfManage,
  };
}
