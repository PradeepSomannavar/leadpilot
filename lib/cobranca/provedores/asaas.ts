import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { documentoDoPagador } from "@/lib/cobranca/documento";
import { FUSO_PADRAO } from "@/lib/cobranca/fuso";
import { MOEDAS_DO_ASAAS } from "@/lib/cobranca/vocabulario";
import { logger } from "@/lib/logger";

import { ErroDoProvedor, type AdaptadorDeCobranca, type Modo, type PlanoParaProvedor, type SinalDoWebhook, type Situacao, type WebhookPreparado } from "./contrato";

export const ASAAS_API_BASE = {
  producao: "https://api.asaas.com/v3",
  teste: "https://api-sandbox.asaas.com/v3",
} as const satisfies Record<Modo, string>;

const ATTEMPTS = 3;
const WAIT_MAXIMUM_MS = 5_000;
const TIME_LIMIT_MS = 20_000;
const PREFIX_OF_KEY = /^\$aact_(prod|hmlg)_\S{16,}$/;
const CODE_SAFE = /^[A-Za-z0-9_.:-]{1,80}$/;
const HOSTS_OF_LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface DependenciasDoAsaas {
  lerChave: () => Promise<string | null>;
  fetch?: typeof fetch;
  baseUrl?: string;
  esperar?: (ms: number) => Promise<void>;
  agora?: () => Date;
  marca: string;
}

export function modoDaChaveAsaas(key: string): Modo | null {
  const m = PREFIX_OF_KEY.exec(key);
  if (!m) return null;
  return m[1] === "prod" ? "producao" : "teste";
}

function requireCurrencyOfAsaas(plan: PlanoParaProvedor): void {
  if (!MOEDAS_DO_ASAAS.includes(plan.moeda)) throw new ErroDoProvedor(null, "moeda_nao_suportada", false);
}

function baseOfLoopback(base: string): boolean {
  if (!URL.canParse(base)) return false;
  const u = new URL(base);
  return (u.protocol === "http:" || u.protocol === "https:") && HOSTS_OF_LOOPBACK.has(u.hostname);
}

function callbackOfReturn(urlOfReturn: string, againstDouble: boolean): { successUrl: string; autoRedirect: true } | null {
  if (!URL.canParse(urlOfReturn)) return null;
  const returnValue = new URL(urlOfReturn);
  const protocolOk = returnValue.protocol === "https:" || (againstDouble && baseOfLoopback(urlOfReturn));
  if (!protocolOk || returnValue.username || returnValue.password || returnValue.hash) return null;
  returnValue.searchParams.set("voltou", "1");
  return { successUrl: returnValue.toString(), autoRedirect: true };
}

function rejectionWithoutEffect(e: unknown): e is ErroDoProvedor {
  return e instanceof ErroDoProvedor && e.status !== null && e.status >= 400 && e.status < 500 && e.status !== 401 && !e.transitorio;
}

const bodyOfError = z.object({ errors: z.array(z.object({ code: z.string().optional() })) });

export function erroDoAsaas(status: number, bodyLocal: unknown): ErroDoProvedor {
  const read = bodyOfError.safeParse(bodyLocal);
  const raw = read.success ? read.data.errors[0]?.code : undefined;
  const codeLocal = raw !== undefined && CODE_SAFE.test(raw) ? raw : undefined;
  if (status === 401) return new ErroDoProvedor(401, "chave_invalida", false, true);
  if (status === 403) return new ErroDoProvedor(403, codeLocal ?? "sem_permissao", false, true);
  if (status === 429) return new ErroDoProvedor(429, "rate_limit", true);
  if (status >= 500) return new ErroDoProvedor(status, "provedor_fora", true);
  return new ErroDoProvedor(status, codeLocal ?? (status === 404 ? "nao_encontrado" : "recusado"), false);
}

function wait(attempt: number, requested: string | null): number {
  const ms = requested !== null && /^\d+$/.test(requested) ? Number(requested) * 1000 : 500 * 2 ** (attempt - 1);
  return Math.min(ms, WAIT_MAXIMUM_MS);
}

function readLocal<T>(schema: z.ZodType<T>, dataLocal: unknown): T {
  const readLocal2 = schema.safeParse(dataLocal);
  if (!readLocal2.success) throw new ErroDoProvedor(200, "resposta_invalida", false);
  return readLocal2.data;
}

const withId = z.object({ id: z.string().min(1), deleted: z.boolean().nullish() });
const UUID = z.string().uuid();
const billingOfAsaas = z.object({
  id: z.string().min(1),
  status: z.string(),
  dueDate: z.string(),
  subscription: z.string().nullish(),
  invoiceUrl: z.string().nullish(),
});
type BillingOfAsaas = z.infer<typeof billingOfAsaas>;
const byDueDate = (a: BillingOfAsaas, b: BillingOfAsaas) => a.dueDate.localeCompare(b.dueDate);
const CYCLE_OF_INTERVAL = { mes: "MONTHLY", ano: "YEARLY" } as const;
const subscriptionOfAsaas = z.object({
  id: z.string().min(1),
  status: z.string(),
  deleted: z.boolean().nullish(),
  cycle: z.string(),
  dateCreated: z.string(),
  value: z.number().nullish(),
});
type SubscriptionOfAsaas = z.infer<typeof subscriptionOfAsaas>;
const isTerminal = (s: SubscriptionOfAsaas) => s.deleted === true || s.status === "INACTIVE" || s.status === "EXPIRED";
const STATUS_PAID_ITEMS = ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"] as const;
const PAID = new Set<string>(STATUS_PAID_ITEMS);
const REFUNDED = new Set(["REFUNDED", "CHARGEBACK_REQUESTED", "CHARGEBACK_DISPUTE"]);

function uuidOfOrg(id: string): string {
  const readLocal3 = UUID.safeParse(id);
  if (!readLocal3.success) throw new ErroDoProvedor(null, "org_invalida", false);
  return readLocal3.data;
}
const listOfAsaas = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item) });

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PARTS_IN_SP = new Intl.DateTimeFormat("en-US", {
  timeZone: FUSO_PADRAO,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const DAYS_OF_CYCLE: Record<string, number> = { WEEKLY: 7, BIWEEKLY: 14 };
const MONTHS_OF_CYCLE: Record<string, number> = { MONTHLY: 1, BIMONTHLY: 2, QUARTERLY: 3, SEMIANNUALLY: 6, YEARLY: 12 };

function partsInSaoPaulo(instant: number) {
  const parts = PARTS_IN_SP.formatToParts(new Date(instant));
  const v = (typeLocal: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === typeLocal)?.value);
  return { ano: v("year"), mes: v("month"), dia: v("day"), hora: v("hour"), minuto: v("minute"), segundo: v("second") };
}

function readDataCivil(data: string): [number, number, number] {
  const m = CALENDAR_DATE.exec(data);
  const [a, monthLocal, d] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [Number.NaN, Number.NaN, Number.NaN];
  const checked = new Date(Date.UTC(a, monthLocal - 1, d));
  if (!m || checked.getUTCFullYear() !== a || checked.getUTCMonth() !== monthLocal - 1 || checked.getUTCDate() !== d) {
    throw new ErroDoProvedor(200, "resposta_invalida", false);
  }
  return [a, monthLocal, d];
}

export function dataCivilEmSaoPaulo(instantLocal: Date): string {
  const p = partsInSaoPaulo(instantLocal.getTime());
  return `${p.ano}-${String(p.mes).padStart(2, "0")}-${String(p.dia).padStart(2, "0")}`;
}

export function fimDoDiaEmSaoPaulo(data: string): Date {
  const [a, m, d] = readDataCivil(data);
  const clock = Date.UTC(a, m - 1, d, 23, 59, 59);
  let instantLocal2 = clock + 3 * 3_600_000;
  for (let returnLocal = 0; returnLocal < 2; returnLocal += 1) {
    const p = partsInSaoPaulo(instantLocal2);
    instantLocal2 = clock - (Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo) - instantLocal2);
  }
  return new Date(instantLocal2);
}

export function somarCiclo(data: string, cycleLocal: string): string {
  const [a, m, d] = readDataCivil(data);
  const days = DAYS_OF_CYCLE[cycleLocal];
  if (days !== undefined) return new Date(Date.UTC(a, m - 1, d + days)).toISOString().slice(0, 10);
  const months = MONTHS_OF_CYCLE[cycleLocal];
  if (months === undefined) throw new ErroDoProvedor(200, "resposta_invalida", false);
  const lastDay = new Date(Date.UTC(a, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export const EVENTOS_DO_WEBHOOK_ASAAS = [
  "PAYMENT_CONFIRMED",
  "PAYMENT_RECEIVED",
  "PAYMENT_OVERDUE",
  "PAYMENT_DELETED",
  "PAYMENT_RESTORED",
  "PAYMENT_REFUNDED",
  "PAYMENT_CHARGEBACK_REQUESTED",
  "SUBSCRIPTION_CREATED",
  "SUBSCRIPTION_UPDATED",
  "SUBSCRIPTION_INACTIVATED",
  "SUBSCRIPTION_DELETED",
] as const;

const webhookOfAsaas = z.object({ id: z.string().min(1), url: z.string().nullish(), name: z.string().nullish() });

const eventOfAsaas = z.object({
  id: z.string().min(1).max(100),
  event: z.string().regex(/^[A-Z_]{1,64}$/),
  payment: z.object({ customer: z.string().max(100).nullish() }).nullish(),
  subscription: z.object({ customer: z.string().max(100).nullish() }).nullish(),
});

export function verificarWebhookAsaas(bodyRaw: string, headers: Headers, secret: string, _now?: Date): SinalDoWebhook | null {
  const received = headers.get("asaas-access-token");
  if (!received || !secret) return null;
  const expected = createHash("sha256").update(secret, "utf8").digest();
  if (!timingSafeEqual(createHash("sha256").update(received, "utf8").digest(), expected)) return null;
  let json: unknown = null;
  try {
    json = JSON.parse(bodyRaw);
  } catch {
  }
  const eventLocal = eventOfAsaas.safeParse(json);
  if (eventLocal.success) {
    const { id, event, payment, subscription } = eventLocal.data;
    return { eventoId: id, tipo: event, clienteRef: payment?.customer ?? subscription?.customer ?? null };
  }
  const rawLocal = json !== null && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const typeLocal2 = typeof rawLocal.event === "string" && /^[A-Z_]{1,64}$/.test(rawLocal.event) ? rawLocal.event : "DESCONHECIDO";
  const summary = createHash("sha256").update(bodyRaw, "utf8").digest("hex").slice(0, 40);
  return { eventoId: `forma:${summary}`, tipo: typeLocal2, clienteRef: null };
}

export function criarAdaptadorAsaas(dep: DependenciasDoAsaas): AdaptadorDeCobranca {
  if (dep.baseUrl !== undefined && !baseOfLoopback(dep.baseUrl)) {
    throw new Error("Asaas API base refused: only the official one or loopback");
  }
  const search = dep.fetch ?? fetch;
  const waitLocal = dep.esperar ?? ((ms: number) => new Promise<void>((ready) => setTimeout(ready, ms)));
  const userAgent = `cobranca-do-revendedor/${dep.marca}`;
  const now = dep.agora ?? (() => new Date());

  function linkSafe(u: string | null | undefined): string | null {
    if (!u || !URL.canParse(u)) return null;
    const schemaLocal = new URL(u).protocol;
    if (schemaLocal === "https:" || (schemaLocal === "http:" && dep.baseUrl !== undefined)) return u;
    logger.warn("cobranca.link_invalido", { esquema: schemaLocal });
    return null;
  }

  async function chargesOfSubscription(subscriptionRef: string): Promise<BillingOfAsaas[]> {
    const path = `/payments?subscription=${encodeURIComponent(subscriptionRef)}&limit=100`;
    return [...readLocal(listOfAsaas(billingOfAsaas), await call("GET", path)).data].sort(byDueDate);
  }

  async function credential(): Promise<{ chave: string; base: string }> {
    const keyLocal = await dep.lerChave();
    const mode = keyLocal === null ? null : modoDaChaveAsaas(keyLocal);
    if (keyLocal === null || mode === null) throw new ErroDoProvedor(null, "sem_chave", false, true);
    if (dep.baseUrl === undefined) return { chave: keyLocal, base: ASAAS_API_BASE[mode] };
    if (mode === "producao") throw new ErroDoProvedor(null, "chave_real_fora_do_asaas", false, true);
    return { chave: keyLocal, base: dep.baseUrl.replace(/\/+$/, "") };
  }

  async function call(
    methodLocal: "GET" | "POST" | "PUT" | "DELETE",
    pathLocal: string,
    bodyLocal2?: Record<string, unknown>,
  ): Promise<unknown> {
    const { chave: keyLocal2, base } = await credential();
    const headers: Record<string, string> = { access_token: keyLocal2, "user-agent": userAgent, accept: "application/json" };
    const body = bodyLocal2 === undefined ? undefined : JSON.stringify(bodyLocal2);
    if (body !== undefined) headers["content-type"] = "application/json";
    for (let attemptLocal = 1; ; attemptLocal += 1) {
      let error: ErroDoProvedor;
      let requestedLocal: string | null = null;
      try {
        const r = await search(`${base}${pathLocal}`, {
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
        error = erroDoAsaas(r.status, await r.json().catch(() => null));
        requestedLocal = r.headers.get("retry-after") ?? r.headers.get("ratelimit-reset");
      } catch (e) {
        if (e instanceof ErroDoProvedor) throw e;
        error = new ErroDoProvedor(null, "sem_resposta", true);
      }
      const repeatable = methodLocal === "POST" ? error.status === 429 : error.transitorio;
      if (!(attemptLocal < ATTEMPTS && repeatable)) throw error;
      logger.warn("cobranca.asaas.nova_tentativa", { status: error.status, codigo: error.codigo, tentativa: attemptLocal });
      await waitLocal(wait(attemptLocal, requestedLocal));
    }
  }

  async function customerExists(customerRef: string): Promise<boolean> {
    try {
      return readLocal(withId, await call("GET", `/customers/${encodeURIComponent(customerRef)}`)).deleted !== true;
    } catch (e) {
      if (e instanceof ErroDoProvedor && e.status === 404) return false;
      throw e;
    }
  }

  async function testKey(options?: { modoExigido?: Modo }): ReturnType<AdaptadorDeCobranca["testarChave"]> {
    const keyLocal3 = await dep.lerChave();
    const modeLocal = keyLocal3 === null ? null : modoDaChaveAsaas(keyLocal3);
    if (modeLocal === null) return { ok: false, motivo: "chave_invalida" };
    const otherMode = options?.modoExigido !== undefined && options.modoExigido !== modeLocal;
    if (otherMode || (modeLocal === "producao" && dep.baseUrl !== undefined)) return { ok: false, motivo: "modo_divergente", modo: modeLocal };
    try {
      readLocal(listOfAsaas(z.unknown()), await call("GET", "/customers?limit=1"));
      return { ok: true, modo: modeLocal };
    } catch (e) {
      if (!(e instanceof ErroDoProvedor)) throw e;
      if (e.status === 401) return { ok: false, motivo: "chave_invalida" };
      if (e.status === 403) return { ok: false, motivo: "sem_permissao" };
      return { ok: false, motivo: "provedor_fora" };
    }
  }

  const nameOfWebhook = `Reseller billing ${dep.marca}`;

  async function deleteWebhook(id: string): Promise<void> {
    try {
      await call("DELETE", `/webhooks/${encodeURIComponent(id)}`);
    } catch (e) {
      if (!(e instanceof ErroDoProvedor && e.status === 404)) throw e;
    }
  }

  const baseOfUrl = (url: string) => url.split("?")[0] ?? url;

  async function removeWebhooks(url: string, except?: string): Promise<number> {
    const base = baseOfUrl(url);
    const our = readLocal(listOfAsaas(webhookOfAsaas), await call("GET", "/webhooks?limit=100")).data.filter(
      (w) => w.id !== except && (baseOfUrl(w.url ?? "") === base || w.name === nameOfWebhook),
    );
    for (const w of our) await deleteWebhook(w.id);
    return our.length;
  }

  async function prepareWebhook(
    url: string,
    emailOfOwner: string,
  ): Promise<WebhookPreparado | { manual: { url: string; segredo: string; eventos: string[] } }> {
    const secretLocal = randomBytes(32).toString("base64url");
    url = `${baseOfUrl(url)}?conexao=${randomBytes(4).toString("hex")}`;
    let created: string;
    try {
      created = readLocal(
        withId,
        await call("POST", "/webhooks", {
          name: nameOfWebhook,
          url,
          email: emailOfOwner,
          enabled: true,
          interrupted: false,
          apiVersion: 3,
          sendType: "SEQUENTIALLY",
          authToken: secretLocal,
          events: [...EVENTOS_DO_WEBHOOK_ASAAS],
        }),
      ).id;
    } catch (e) {
      const definitive = e instanceof ErroDoProvedor && !e.transitorio && e.status !== null && e.status >= 400 && e.status !== 401;
      if (!definitive) throw e;
      logger.warn("cobranca.asaas.webhook_manual", { status: e.status, codigo: e.codigo });
      return { manual: { url, segredo: secretLocal, eventos: [...EVENTOS_DO_WEBHOOK_ASAAS] } };
    }
    return {
      segredo: secretLocal,
      confirmar: async () => {
        await removeWebhooks(url, created);
      },
      desfazer: async () => {
        await deleteWebhook(created);
      },
    };
  }

  async function ensureCustomer(org: Parameters<AdaptadorDeCobranca["garantirCliente"]>[0]): Promise<string> {
    const orgId = uuidOfOrg(org.id);
    if (org.documento === null) throw new ErroDoProvedor(null, "documento_obrigatorio", false);
    const document = documentoDoPagador(org.documento);
    if (document === null) throw new ErroDoProvedor(null, "documento_invalido", false);
    const query = new URLSearchParams({ externalReference: orgId, limit: "10" });
    const found = readLocal(listOfAsaas(withId), await call("GET", `/customers?${query}`)).data.find((c) => c.deleted !== true);
    if (found) return found.id;
    return readLocal(
      withId,
      await call("POST", "/customers", {
        name: org.nome,
        email: org.email,
        cpfCnpj: document,
        externalReference: orgId,
        notificationDisabled: true,
      }),
    ).id;
  }

  async function startSubscription(
    p: Parameters<AdaptadorDeCobranca["iniciarAssinatura"]>[0],
  ): ReturnType<AdaptadorDeCobranca["iniciarAssinatura"]> {
    requireCurrencyOfAsaas(p.plano);
    let callback = callbackOfReturn(p.urlDeVolta, dep.baseUrl !== undefined);
    const orgId = uuidOfOrg(p.orgId);
    const pathLocal2 = `/subscriptions?customer=${encodeURIComponent(p.clienteRef)}&status=ACTIVE&limit=10`;
    const activeItems = readLocal(listOfAsaas(withId), await call("GET", pathLocal2)).data.filter((s) => s.deleted !== true);
    const today = dataCivilEmSaoPaulo(now());
    const endOfTest = p.trialAte === null ? null : dataCivilEmSaoPaulo(p.trialAte);
    const create = async () =>
      readLocal(
        withId,
        await call("POST", "/subscriptions", {
          customer: p.clienteRef,
          billingType: "UNDEFINED",
          value: p.plano.precoCents / 100,
          cycle: CYCLE_OF_INTERVAL[p.plano.intervalo],
          nextDueDate: endOfTest !== null && endOfTest > today ? endOfTest : today,
          ...(callback ? { callback } : {}),
          description: p.plano.nome,
          externalReference: orgId,
        }),
      ).id;
    let subscriptionRefLocal = activeItems[0]?.id;
    if (subscriptionRefLocal === undefined) {
      try {
        subscriptionRefLocal = await create();
      } catch (e) {
        if (!(callback && rejectionWithoutEffect(e))) throw e;
        logger.warn("cobranca.asaas.callback_nao_aplicado", { status: e.status, codigo: e.codigo, ponto: "assinatura" });
        callback = null;
        subscriptionRefLocal = await create();
      }
    }
    const first = (await chargesOfSubscription(subscriptionRefLocal)).find((c) => c.status === "PENDING" || c.status === "OVERDUE");
    if (first === undefined) throw new ErroDoProvedor(null, "cobranca_ainda_nao_gerada", true);
    const url = linkSafe(first.invoiceUrl);
    if (url === null) throw new ErroDoProvedor(200, "resposta_invalida", false);
    if (callback) {
      try {
        await call("PUT", `/payments/${encodeURIComponent(first.id)}`, { callback });
      } catch (e) {
        if (!(e instanceof ErroDoProvedor)) throw e;
        logger.warn("cobranca.asaas.callback_nao_aplicado", { status: e.status, codigo: e.codigo, ponto: "fatura" });
      }
    }
    return { url, expiraEm: null, assinaturaRef: subscriptionRefLocal, sessaoId: first.id };
  }

  async function startAdjustmentProportional(p: Parameters<AdaptadorDeCobranca["iniciarAjusteProporcional"]>[0]) {
    requireCurrencyOfAsaas(p.plano);
    const externalReference = `upgrade:${uuidOfOrg(p.orgId)}:${p.chaveIdempotencia}`;
    const queryLocal = new URLSearchParams({ customer: p.clienteRef, externalReference, limit: "10" });
    const existing = readLocal(listOfAsaas(billingOfAsaas), await call("GET", `/payments?${queryLocal}`)).data;
    let paymentLocal = existing.find((c) => c.status === "PENDING" || c.status === "OVERDUE");
    if (!paymentLocal) {
      paymentLocal = readLocal(billingOfAsaas, await call("POST", "/payments", {
        customer: p.clienteRef,
        billingType: "UNDEFINED",
        value: p.valorCents / 100,
        dueDate: dataCivilEmSaoPaulo(now()),
        description: `Prorated adjustment — ${p.plano.nome}`,
        externalReference,
      }));
    }
    const url = linkSafe(paymentLocal.invoiceUrl);
    if (url === null) throw new ErroDoProvedor(200, "resposta_invalida", false);
    return { pagamentoRef: paymentLocal.id, url };
  }

  async function readPaymentProportional(paymentRef: string): Promise<"pendente" | "pago" | "encerrado"> {
    const paymentLocal2 = readLocal(billingOfAsaas, await call("GET", `/payments/${encodeURIComponent(paymentRef)}`));
    if (PAID.has(paymentLocal2.status)) return "pago";
    if (paymentLocal2.status === "PENDING" || paymentLocal2.status === "OVERDUE" || paymentLocal2.status === "AWAITING_RISK_ANALYSIS") return "pendente";
    return "encerrado";
  }

  async function expireSession(sessionId: string): Promise<void> {
    if (!sessionId.startsWith("pay_")) throw new ErroDoProvedor(422, "sessao_de_outro_provedor", false);
    try {
      await call("DELETE", `/payments/${encodeURIComponent(sessionId)}`);
    } catch (e) {
      if (e instanceof ErroDoProvedor && (e.status === 404 || (e.codigo === "resposta_invalida" && (e.status ?? 0) < 300))) return;
      throw e;
    }
  }

  async function readStatus(p: { clienteRef: string }): Promise<Situacao> {
    const customerLocal = encodeURIComponent(p.clienteRef);
    const [subscriptions, paidItems] = await Promise.all([
      call("GET", `/subscriptions?customer=${customerLocal}&includeDeleted=true&limit=100`).then(
        (d) => readLocal(listOfAsaas(subscriptionOfAsaas), d).data,
      ),
      Promise.all(
        STATUS_PAID_ITEMS.map((s) =>
          call("GET", `/payments?customer=${customerLocal}&status=${s}&limit=100`).then((d) => readLocal(listOfAsaas(billingOfAsaas), d).data),
        ),
      ).then((lists) => lists.flat()),
    ]);
    const recent = [...subscriptions].sort((a, b) => b.dateCreated.localeCompare(a.dateCreated));
    const liveItems = recent.filter((s) => !isTerminal(s));
    const primary = liveItems[0] ?? null;
    const reference = primary ?? recent[0] ?? null;
    const ofPrimary = primary ? await chargesOfSubscription(primary.id) : [];
    const todayLocal = dataCivilEmSaoPaulo(now());
    const exists = ofPrimary.some((c) => PAID.has(c.status));
    const lastPaidOfPrimary = ofPrimary.filter((c) => PAID.has(c.status)).sort((a, b) => b.dueDate.localeCompare(a.dueDate))[0];
    const current = ofPrimary.filter((c) => c.dueDate <= todayLocal).at(-1);
    const due = ofPrimary.filter((c) => c.status === "OVERDUE");
    if (current !== undefined && REFUNDED.has(current.status)) due.push(current);
    const inDelay = due.length > 0;
    const cycleOf = new Map(subscriptions.map((s) => [s.id, s.cycle]));
    const ends = paidItems.flatMap((c) => {
      const cycleLocal2 = c.subscription ? cycleOf.get(c.subscription) : undefined;
      return cycleLocal2 === undefined ? [] : [fimDoDiaEmSaoPaulo(somarCiclo(c.dueDate, cycleLocal2)).getTime()];
    });
    const open = ofPrimary.find((c) => c.status === "OVERDUE") ?? ofPrimary.find((c) => c.status === "PENDING");
    const moreOld = due.map((c) => c.dueDate).sort()[0];
    return {
      assinaturaRef: reference?.id ?? null,
      existe: exists,
      assinaturasVivas: liveItems.length,
      cancelada: recent.length > 0 && primary === null,
      cancelaNoFim: false,
      emAtraso: inDelay,
      vencidaDesde: moreOld === undefined ? null : fimDoDiaEmSaoPaulo(moreOld),
      proximoVencimento: ends.length > 0 ? new Date(Math.max(...ends)) : null,
      periodoPagoDesde: lastPaidOfPrimary
        ? new Date(fimDoDiaEmSaoPaulo(lastPaidOfPrimary.dueDate).getTime() - 24 * 60 * 60 * 1000 + 1000)
        : null,
      jaPagou: paidItems.length > 0,
      emTesteNoProvedorAte: null,
      pagamentoSemAssinaturaViva: false,
      linkDePagamento: linkSafe(open?.invoiceUrl),
      precoCents: primary?.value === null || primary?.value === undefined ? null : Math.round(primary.value * 100),
      statusBruto: primary
        ? [primary.status, exists ? null : "sem_pagamento", inDelay ? "em_atraso" : null].filter(Boolean).join(":")
        : reference
          ? `${reference.deleted === true ? "REMOVIDA" : reference.status}:encerrada`
          : "sem_assinatura",
    };
  }

  async function switchPlan(p: Parameters<AdaptadorDeCobranca["trocarPlano"]>[0]): Promise<void> {
    requireCurrencyOfAsaas(p.plano);
    const todayLocal2 = dataCivilEmSaoPaulo(now());
    const charges = await chargesOfSubscription(p.assinaturaRef);
    if (charges.some((c) => c.status === "OVERDUE" || (c.status === "PENDING" && c.dueDate <= todayLocal2))) {
      throw new ErroDoProvedor(null, "pagamento_do_periodo_pendente", false);
    }
    await call("PUT", `/subscriptions/${encodeURIComponent(p.assinaturaRef)}`, {
      value: p.plano.precoCents / 100,
      description: p.plano.nome,
      updatePendingPayments: true,
    });
  }

  async function cancelInEnd(subscriptionRefLocal2: string): Promise<void> {
    try {
      await call("DELETE", `/subscriptions/${encodeURIComponent(subscriptionRefLocal2)}`);
    } catch (e) {
      if (!(e instanceof ErroDoProvedor && e.status === 404)) throw e;
    }
  }

  async function urlOfManage(p: { clienteRef: string }): Promise<string | null> {
    return (await readStatus({ clienteRef: p.clienteRef })).linkDePagamento;
  }

  return {
    id: "asaas" as const,
    clienteExiste: customerExists,
    testarChave: testKey,
    verificarWebhook: verificarWebhookAsaas,
    prepararWebhook: prepareWebhook,
    removerWebhooks: removeWebhooks,
    garantirCliente: ensureCustomer,
    iniciarAssinatura: startSubscription,
    iniciarAjusteProporcional: startAdjustmentProportional,
    lerPagamentoProporcional: readPaymentProportional,
    expirarSessao: expireSession,
    lerSituacao: readStatus,
    trocarPlano: switchPlan,
    cancelarNoFim: cancelInEnd,
    urlDeGerenciar: urlOfManage,
  };
}
