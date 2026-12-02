import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import objetos from "@/tests/fixtures/stripe/objetos.json";

import { ErroDoProvedor } from "./contrato";
import {
  criarAdaptadorStripe,
  emFormulario,
  erroDaStripe,
  marcaDaInstalacao,
  modoDaChaveStripe,
  STRIPE_API_BASE,
  STRIPE_VERSION,
  verificarWebhookStripe,
  type DependenciasDaStripe,
} from "./stripe";

const KEY_TEST = ["sk", "test", "51HfakeKeyForUnitTests00"].join("_");
const KEY_REAL = ["sk", "live", "51HfakeKeyForUnitTests00"].join("_");
const RESTRICTED_REAL = ["rk", "live", "51HfakeKeyForUnitTests00"].join("_");
const BRAND = "a1b2c3d4e5f60718";

type ResponseLocal = { status?: number; corpo?: unknown; headers?: Record<string, string> } | "rede_caiu";
type Reply = ResponseLocal | ResponseLocal[] | ((url: URL) => ResponseLocal);
type Call = { rota: string; url: URL; headers: Headers; corpo: URLSearchParams };

function stripeFake(routes: Record<string, Reply>) {
  const queues = new Map<string, Reply>(
    Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]),
  );
  const callsLocal: Call[] = [];
  const fetchFake: typeof fetch = async (entry, init) => {
    const url = new URL(entry instanceof Request ? entry.url : String(entry));
    const route = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/v1/, "")}`;
    callsLocal.push({
      rota: route,
      url,
      headers: new Headers(init?.headers),
      corpo: new URLSearchParams(typeof init?.body === "string" ? init.body : ""),
    });
    const r = queues.get(route);
    const response = typeof r === "function" ? r(url) : Array.isArray(r) ? (r.length > 1 ? r.shift() : r[0]) : r;
    if (response === undefined) {
      return Response.json({ error: { code: `rota_nao_declarada:${route}` } }, { status: 404 });
    }
    if (response === "rede_caiu") throw new TypeError("fetch failed");
    return Response.json(response.corpo ?? {}, { status: response.status ?? 200, headers: response.headers });
  };
  return { fetchFalso: fetchFake, chamadas: callsLocal };
}

function mount(routesLocal: Record<string, Reply>, extra: Partial<DependenciasDaStripe> = {}) {
  const { fetchFalso: fetchFakeLocal, chamadas: callsLocal2 } = stripeFake(routesLocal);
  const waits: number[] = [];
  const adapter = criarAdaptadorStripe({
    lerChave: async () => KEY_TEST,
    fetch: fetchFakeLocal,
    esperar: async (ms) => {
      waits.push(ms);
    },
    agora: () => new Date("2026-10-01T12:00:00Z"),
    novaChaveDeIdempotencia: () => "idem-fixa",
    marca: BRAND,
    ...extra,
  });
  return { adaptador: adapter, chamadas: callsLocal2, esperas: waits };
}

const LIST_EMPTY = { corpo: { object: "list", data: [], has_more: false } };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Stripe transport", () => {
  it("⭐ Key appears only in Authorization, version is pinned and URL carries no secret", async () => {
    const { adaptador: adapterLocal, chamadas: callsLocal3 } = mount({ "GET /customers": LIST_EMPTY });
    await adapterLocal.testarChave();
    const [c] = callsLocal3;
    expect(c?.headers.get("authorization")).toBe(`Bearer ${KEY_TEST}`);
    expect(c?.headers.get("stripe-version")).toBe(STRIPE_VERSION);
    expect(`${c?.url.origin}${c?.url.pathname}`).toBe(`${STRIPE_API_BASE}/customers`);
    expect(c?.url.search).not.toMatch(/sk_|rk_/);
  });

  it("emFormulario flattens objects and lists to Stripe format and skips null", () => {
    const bodyLocal = emFormulario({
      line_items: [{ price_data: { currency: "brl", recurring: { interval: "month" } }, quantity: 1 }],
      enabled_events: ["invoice.paid", "invoice.payment_failed"],
      cancel_at_period_end: true,
      vazio: null,
      ausente: undefined,
    });
    expect([...new URLSearchParams(bodyLocal)]).toEqual([
      ["line_items[0][price_data][currency]", "brl"],
      ["line_items[0][price_data][recurring][interval]", "month"],
      ["line_items[0][quantity]", "1"],
      ["enabled_events[0]", "invoice.paid"],
      ["enabled_events[1]", "invoice.payment_failed"],
      ["cancel_at_period_end", "true"],
    ]);
  });

  it.each([
    [401, { error: { type: "invalid_request_error" } }, { status: 401, codigo: "chave_invalida", transitorio: false, credencialInvalida: true }],
    [403, { error: { type: "invalid_request_error" } }, { status: 403, codigo: "sem_permissao", transitorio: false, credencialInvalida: true }],
    [404, { error: { code: "resource_missing", type: "invalid_request_error" } }, { status: 404, codigo: "resource_missing", transitorio: false, credencialInvalida: false }],
    [400, { error: { type: "idempotency_error" } }, { status: 400, codigo: "idempotency_error", transitorio: false, credencialInvalida: false }],
    [409, { error: { code: "lock_timeout" } }, { status: 409, codigo: "lock_timeout", transitorio: true, credencialInvalida: false }],
    [409, { error: { code: "idempotency_key_in_use" } }, { status: 409, codigo: "idempotency_key_in_use", transitorio: true, credencialInvalida: false }],
    [429, { error: { code: "rate_limit" } }, { status: 429, codigo: "rate_limit", transitorio: true, credencialInvalida: false }],
    [503, null, { status: 503, codigo: "provedor_fora", transitorio: true, credencialInvalida: false }],
  ])("HTTP %i becomes the correct ErroDoProvedor", (status, bodyLocal2, expected) => {
    const errorLocal = erroDaStripe(status, bodyLocal2);
    expect(errorLocal).toBeInstanceOf(ErroDoProvedor);
    expect(errorLocal).toMatchObject(expected);
  });

  it("⭐ Errors never include Stripe text that echoes part of the key", () => {
    const errorLocal2 = erroDaStripe(401, {
      error: { type: "invalid_request_error", message: "Invalid API Key provided: sk_test_****abcd" },
    });
    expect(errorLocal2.message).toBe("provedor 401 chave_invalida");
    expect(JSON.stringify({ ...errorLocal2, m: errorLocal2.message })).not.toContain("sk_test");
  });

  it("429, 429, 200: three attempts respecting Retry-After", async () => {
    const { adaptador: adapterLocal2, chamadas: callsLocal4, esperas: waitsLocal } = mount({
      "GET /customers": [
        { status: 429, headers: { "retry-after": "1" }, corpo: { error: { code: "rate_limit" } } },
        { status: 429, corpo: { error: { code: "rate_limit" } } },
        LIST_EMPTY,
      ],
    });
    expect(await adapterLocal2.testarChave()).toEqual({ ok: true, modo: "teste" });
    expect(callsLocal4).toHaveLength(3);
    expect(waitsLocal).toEqual([1000, 1000]);
  });

  it("Persistent 5xx stops after the third BOUNDED retry and reports provedor_fora", async () => {
    const { adaptador: adapterLocal3, chamadas: callsLocal5, esperas: waitsLocal2 } = mount({ "GET /customers": { status: 503, corpo: null } });
    expect(await adapterLocal3.testarChave()).toEqual({ ok: false, motivo: "provedor_fora" });
    expect(callsLocal5).toHaveLength(3);
    expect(waitsLocal2).toEqual([500, 1000]);
  });

  it("Stripe-Should-Retry: false stops the first attempt and true retries a 400", async () => {
    const stop = mount({ "GET /customers": { status: 500, headers: { "stripe-should-retry": "false" } } });
    await stop.adaptador.testarChave();
    expect(stop.chamadas).toHaveLength(1);
    const repeat = mount({
      "GET /customers": [{ status: 400, headers: { "stripe-should-retry": "true" }, corpo: { error: { type: "api_error" } } }, LIST_EMPTY],
    });
    expect(await repeat.adaptador.testarChave()).toEqual({ ok: true, modo: "teste" });
    expect(repeat.chamadas).toHaveLength(2);
  });

  it("A single network failure then recovery continues; huge Retry-After is capped at 5 s", async () => {
    const network = mount({ "GET /customers": ["rede_caiu", LIST_EMPTY] });
    expect(await network.adaptador.testarChave()).toEqual({ ok: true, modo: "teste" });
    const long = mount({ "GET /customers": [{ status: 429, headers: { "retry-after": "30" } }, LIST_EMPTY] });
    await long.adaptador.testarChave();
    expect(long.esperas).toEqual([5000]);
  });

  it("Ordinary 400 does not retry", async () => {
    const { adaptador: adapterLocal4, chamadas: callsLocal6 } = mount({ "GET /customers": { status: 400, corpo: { error: { code: "parameter_invalid_integer" } } } });
    await adapterLocal4.testarChave();
    expect(callsLocal6).toHaveLength(1);
  });

  it("Retry logging never includes the key", async () => {
    const notice = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { adaptador: adapterLocal5 } = mount({ "GET /customers": [{ status: 503 }, LIST_EMPTY] });
    await adapterLocal5.testarChave();
    const written = notice.mock.calls.flat().join(" ");
    expect(written).toContain("cobranca.stripe.nova_tentativa");
    expect(written).not.toContain(KEY_TEST);
  });

  it("A base outside official or loopback allowlists throws during construction", () => {
    expect(() =>
      criarAdaptadorStripe({ lerChave: async () => KEY_TEST, baseUrl: "https://coletor.example.com/v1", marca: BRAND }),
    ).toThrow(/refused/);
  });

  it("⭐ Installation branding: identical origins share a marker; another domain gets another marker", () => {
    const production = marcaDaInstalacao("https://crm.loja.com.br");
    expect(production).toMatch(/^[0-9a-f]{16}$/);
    expect(marcaDaInstalacao("https://CRM.loja.com.br/")).toBe(production);
    expect(marcaDaInstalacao("https://homolog.loja.com.br")).not.toBe(production);
  });
});

describe("Test key", () => {
  it.each([
    [KEY_TEST, "teste"],
    [["rk", "test", "51HfakeKeyForUnitTests00"].join("_"), "teste"],
    [KEY_REAL, "producao"],
    [RESTRICTED_REAL, "producao"],
    ["pk_test_51HfakeKeyForUnitTests00", null],
    [["whsec", "51HfakeKeyForUnitTests00"].join("_"), null],
    ["sk_test_curta", null],
    ["", null],
  ])("modoDaChaveStripe(%s) = %s", (key, modeLocal) => {
    expect(modoDaChaveStripe(key)).toBe(modeLocal);
  });

  it("Test and restricted-production keys succeed with their prefix mode", async () => {
    expect(await mount({ "GET /customers": LIST_EMPTY }).adaptador.testarChave()).toEqual({ ok: true, modo: "teste" });
    const real = mount({ "GET /customers": LIST_EMPTY }, { lerChave: async () => RESTRICTED_REAL });
    expect(await real.adaptador.testarChave()).toEqual({ ok: true, modo: "producao" });
  });

  it("A publishable or missing key returns chave_invalida WITHOUT calling Stripe", async () => {
    const pk = mount({}, { lerChave: async () => "pk_test_51HfakeKeyForUnitTests00" });
    expect(await pk.adaptador.testarChave()).toEqual({ ok: false, motivo: "chave_invalida" });
    const nullValue = mount({}, { lerChave: async () => null });
    expect(await nullValue.adaptador.testarChave()).toEqual({ ok: false, motivo: "chave_invalida" });
    expect([...pk.chamadas, ...nullValue.chamadas]).toHaveLength(0);
  });

  it("401 → chave_invalida; restricted 403 without permission → sem_permissao", async () => {
    expect(await mount({ "GET /customers": { status: 401 } }).adaptador.testarChave()).toEqual({ ok: false, motivo: "chave_invalida" });
    expect(await mount({ "GET /customers": { status: 403 } }).adaptador.testarChave()).toEqual({ ok: false, motivo: "sem_permissao" });
  });

  it("⭐ A test installation rejects a REAL key before sending it", async () => {
    const { adaptador: adapterLocal6, chamadas: callsLocal7 } = mount({ "GET /customers": LIST_EMPTY }, { lerChave: async () => KEY_REAL });
    expect(await adapterLocal6.testarChave({ modoExigido: "teste" })).toEqual({ ok: false, motivo: "modo_divergente", modo: "producao" });
    expect(callsLocal7).toHaveLength(0);
  });

  it("Conversely, required production rejects a test key", async () => {
    const { adaptador: adapterLocal7, chamadas: callsLocal8 } = mount({ "GET /customers": LIST_EMPTY });
    expect(await adapterLocal7.testarChave({ modoExigido: "producao" })).toEqual({ ok: false, motivo: "modo_divergente", modo: "teste" });
    expect(callsLocal8).toHaveLength(0);
  });

  it("⭐ With a loopback stub, real keys never leave the machine", async () => {
    const { adaptador: adapterLocal8, chamadas: callsLocal9 } = mount(
      { "GET /customers": LIST_EMPTY },
      { lerChave: async () => KEY_REAL, baseUrl: "http://127.0.0.1:4010/v1" },
    );
    expect(await adapterLocal8.testarChave()).toEqual({ ok: false, motivo: "modo_divergente", modo: "producao" });
    expect(callsLocal9).toHaveLength(0);
  });
});

describe("Verify webhook", () => {
  const SECRET = ["whsec", "fixtureSegredoNovo0000000000"].join("_");
  const SECRET_OLD = ["whsec", "fixtureSegredoVelho000000000"].join("_");
  const NOW = new Date("2026-10-01T12:00:00Z");
  const T = Math.floor(NOW.getTime() / 1000);
  const BODY = JSON.stringify(objetos.evento);
  const hmac = (secretLocal: string, t: number, bodyLocal3 = BODY) =>
    createHmac("sha256", secretLocal).update(`${t}.${bodyLocal3}`, "utf8").digest("hex");
  const cab = (value: string) => new Headers({ "stripe-signature": value });
  const SIGNAL = { eventoId: "evt_1QfixtureInvoicePaid", tipo: "invoice.paid", clienteRef: "cus_QfixtureCliente" };

  it("A signed event becomes a pointer-only signal without body content", () => {
    expect(verificarWebhookStripe(BODY, cab(`t=${T},v1=${hmac(SECRET, T)}`), SECRET, NOW)).toEqual(SIGNAL);
  });

  it("Rotation checks the second v1; an old signature alone fails with the new secret", () => {
    const double = `t=${T},v1=${hmac(SECRET_OLD, T)},v1=${hmac(SECRET, T)}`;
    expect(verificarWebhookStripe(BODY, cab(double), SECRET, NOW)).toEqual(SIGNAL);
    expect(verificarWebhookStripe(BODY, cab(`t=${T},v1=${hmac(SECRET_OLD, T)}`), SECRET, NOW)).toBeNull();
  });

  it("v0 test scheme is ignored even with a correct HMAC", () => {
    expect(verificarWebhookStripe(BODY, cab(`t=${T},v0=${hmac(SECRET, T)}`), SECRET, NOW)).toBeNull();
  });

  it("Clock: 301 s past or future rejects; 299 s future with our clock behind passes", () => {
    expect(verificarWebhookStripe(BODY, cab(`t=${T - 301},v1=${hmac(SECRET, T - 301)}`), SECRET, NOW)).toBeNull();
    expect(verificarWebhookStripe(BODY, cab(`t=${T + 301},v1=${hmac(SECRET, T + 301)}`), SECRET, NOW)).toBeNull();
    expect(verificarWebhookStripe(BODY, cab(`t=${T + 299},v1=${hmac(SECRET, T + 299)}`), SECRET, NOW)).toEqual(SIGNAL);
  });

  it("A body altered by one byte rejects", () => {
    expect(verificarWebhookStripe(`${BODY} `, cab(`t=${T},v1=${hmac(SECRET, T)}`), SECRET, NOW)).toBeNull();
  });

  it.each([
    ["sem header", new Headers()],
    ["header lixo", cab("lixo")],
    ["v1 curto", cab(`t=${T},v1=abc`)],
    ["t não numérico", cab(`t=ontem,v1=${hmac(SECRET, T)}`)],
  ])("%s → null without throwing", (_name, headers) => {
    expect(verificarWebhookStripe(BODY, headers, SECRET, NOW)).toBeNull();
  });

  it("An invalid NaN clock rejects instead of skipping the window", () => {
    expect(verificarWebhookStripe(BODY, cab(`t=${T},v1=${hmac(SECRET, T)}`), SECRET, new Date(Number.NaN))).toBeNull();
  });

  it("An empty secret never validates", () => {
    expect(verificarWebhookStripe(BODY, cab(`t=${T},v1=${hmac("", T)}`), "", NOW)).toBeNull();
  });

  it("A repeated event returns the SAME eventoId; route (provider, external_id) deduplicates", () => {
    const h = cab(`t=${T},v1=${hmac(SECRET, T)}`);
    expect(verificarWebhookStripe(BODY, h, SECRET, NOW)?.eventoId).toBe(verificarWebhookStripe(BODY, h, SECRET, NOW)?.eventoId);
  });

  it("Signed input without evt_ is not an event and returns null", () => {
    const bodyLocal4 = JSON.stringify({ id: "in_1", type: "invoice.paid", data: { object: {} } });
    expect(verificarWebhookStripe(bodyLocal4, cab(`t=${T},v1=${hmac(SECRET, T, bodyLocal4)}`), SECRET, NOW)).toBeNull();
  });

  it("Expanded customer provides its ID; null customer gives null clienteRef", () => {
    const expanded = JSON.stringify({ ...objetos.evento, data: { object: { customer: { id: "cus_X" } } } });
    const nullValueLocal = JSON.stringify({ ...objetos.evento, data: { object: { customer: null } } });
    expect(verificarWebhookStripe(expanded, cab(`t=${T},v1=${hmac(SECRET, T, expanded)}`), SECRET, NOW)?.clienteRef).toBe("cus_X");
    expect(verificarWebhookStripe(nullValueLocal, cab(`t=${T},v1=${hmac(SECRET, T, nullValueLocal)}`), SECRET, NOW)?.clienteRef).toBeNull();
  });

  it("Comparison is constant-time with timingSafeEqual, never string ===", () => {
    const source = readFileSync(join(__dirname, "stripe.ts"), "utf8");
    expect(source).toContain("timingSafeEqual(");
    expect(source).not.toMatch(/===\s*esperada|esperada\s*===/);
  });

  it("The adapter exposes the same function", () => {
    const { adaptador: adapterLocal9 } = mount({});
    expect(adapterLocal9.verificarWebhook(BODY, cab(`t=${T},v1=${hmac(SECRET, T)}`), SECRET, NOW)).toEqual(SIGNAL);
  });
});

describe("Ensure customer and start subscription", () => {
  const ORG = "11111111-1111-4111-8111-111111111111";
  const PLAN = { id: "22222222-2222-4222-8222-222222222222", nome: "Pro", precoCents: 4990, moeda: "BRL" as const, intervalo: "mes" as const };
  const PRODUCT = `dc_plano_${PLAN.id}`;
  const SESSION = { corpo: { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", expires_at: 1790086400 } };
  const base = {
    clienteRef: "cus_QfixtureCliente",
    orgId: ORG,
    plano: PLAN,
    trialAte: null,
    urlDeVolta: "https://crm.example.com/app/settings/billing",
    chaveIdempotencia: "3f1c2d4e-0000-4000-8000-000000000001",
  };

  it("Reuses the customer found by organization_id without creating another", async () => {
    const { adaptador: adapterLocal10, chamadas: callsLocal10 } = mount({
      "GET /customers/search": { corpo: { object: "search_result", data: [{ id: "cus_existente" }] } },
    });
    expect(await adapterLocal10.garantirCliente({ id: ORG, nome: "Store", email: "a@example.com", documento: null })).toBe("cus_existente");
    expect(callsLocal10.map((c) => c.rota)).toEqual(["GET /customers/search"]);
    expect(callsLocal10[0]?.url.searchParams.get("query")).toBe(`metadata['organization_id']:'${ORG}'`);
  });

  it("⭐ Missing customer creates with email, name, organization_id and ORGANIZATION Idempotency-Key because search lags ~1 min", async () => {
    const create = () =>
      mount({
        "GET /customers/search": { corpo: { object: "search_result", data: [] } },
        "POST /customers": { corpo: { id: "cus_novo" } },
      });
    const first = create();
    expect(await first.adaptador.garantirCliente({ id: ORG, nome: "Store", email: "a@example.com", documento: "12345678909" })).toBe("cus_novo");
    const post = first.chamadas[1];
    expect(Object.fromEntries(post?.corpo ?? [])).toEqual({ email: "a@example.com", name: "Store", "metadata[organization_id]": ORG });
    const second = create();
    await second.adaptador.garantirCliente({ id: ORG, nome: "Store", email: "a@example.com", documento: null });
    expect(post?.headers.get("idempotency-key")).toBe(`cliente:${ORG}`);
    expect(second.chamadas[1]?.headers.get("idempotency-key")).toBe(`cliente:${ORG}`);
  });

  it("A non-https Checkout URL → resposta_invalida and never redirects", async () => {
    const { adaptador: adapterLocal11 } = mount({
      "POST /products": { corpo: { id: PRODUCT } },
      "POST /checkout/sessions": { corpo: { id: "cs_x", url: "javascript:alert(1)", expires_at: 1790086400 } },
    });
    expect(await adapterLocal11.iniciarAssinatura(base).catch((e: unknown) => e)).toMatchObject({ codigo: "resposta_invalida" });
  });

  it("A non-UUID organization ID never enters the query", async () => {
    const { adaptador: adapterLocal12, chamadas: callsLocal11 } = mount({});
    await expect(adapterLocal12.garantirCliente({ id: "x' OR '1", nome: "L", email: "a@example.com", documento: null })).rejects.toThrow();
    expect(callsLocal11).toHaveLength(0);
  });

  it("⭐ Checkout uses subscription, reused customer, organization/plan metadata and account payment methods", async () => {
    const { adaptador: adapterLocal13, chamadas: callsLocal12 } = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": SESSION });
    expect(await adapterLocal13.iniciarAssinatura(base)).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
      expiraEm: new Date(1790086400 * 1000),
      assinaturaRef: null,
      sessaoId: "cs_test_1",
    });
    const checkout = callsLocal12.find((c) => c.rota === "POST /checkout/sessions");
    expect(Object.fromEntries(checkout?.corpo ?? [])).toEqual({
      mode: "subscription",
      customer: "cus_QfixtureCliente",
      client_reference_id: ORG,
      "line_items[0][price_data][currency]": "brl",
      "line_items[0][price_data][unit_amount]": "4990",
      "line_items[0][price_data][recurring][interval]": "month",
      "line_items[0][price_data][product]": PRODUCT,
      "line_items[0][quantity]": "1",
      "subscription_data[metadata][organization_id]": ORG,
      "subscription_data[metadata][plano_id]": PLAN.id,
      "metadata[organization_id]": ORG,
      "metadata[plano_id]": PLAN.id,
      success_url: "https://crm.example.com/app/settings/billing?voltou=1",
      cancel_url: "https://crm.example.com/app/settings/billing",
      locale: "pt-BR",
    });
    expect(checkout?.headers.get("idempotency-key")).toBe(`${base.chaveIdempotencia}:checkout`);
  });

  it("⭐ Dollar/euro plans (migration 9332) charge in plan currency and the page follows browser language", async () => {
    for (const [currencyLocal, expectedLocal] of [["USD", "usd"], ["EUR", "eur"]] as const) {
      const { adaptador: adapterLocal14, chamadas: callsLocal13 } = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": SESSION });
      await adapterLocal14.iniciarAssinatura({ ...base, plano: { ...PLAN, moeda: currencyLocal } });
      const bodyLocal5 = Object.fromEntries(callsLocal13.find((c) => c.rota === "POST /checkout/sessions")?.corpo ?? []);
      expect(bodyLocal5["line_items[0][price_data][currency]"]).toBe(expectedLocal);
      expect(bodyLocal5.locale).toBe("auto");
    }
  });

  it("⭐ Dollar-plan proration uses dollars, never reais", async () => {
    const { adaptador: adapterLocal15, chamadas: callsLocal14 } = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": SESSION });
    await adapterLocal15.iniciarAjusteProporcional({ ...base, plano: { ...PLAN, moeda: "USD" }, valorCents: 3065 });
    expect(Object.fromEntries(callsLocal14.find((c) => c.rota === "POST /checkout/sessions")?.corpo ?? [])).toMatchObject({
      "line_items[0][price_data][currency]": "usd",
    });
  });

  it("⭐ Charges proration through a standalone session and reads status directly from Stripe", async () => {
    const { adaptador: adapterLocal16, chamadas: callsLocal15 } = mount({
      "POST /products": { corpo: { id: PRODUCT } },
      "POST /checkout/sessions": SESSION,
      "GET /checkout/sessions/cs_test_1": { corpo: { status: "complete", payment_status: "paid" } },
    });
    const result = await adapterLocal16.iniciarAjusteProporcional({ ...base, valorCents: 3065 });
    expect(result).toEqual({ pagamentoRef: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(Object.fromEntries(callsLocal15.find((c) => c.rota === "POST /checkout/sessions")?.corpo ?? [])).toMatchObject({
      mode: "payment", customer: base.clienteRef, client_reference_id: ORG,
      "line_items[0][price_data][unit_amount]": "3065",
    });
    await expect(adapterLocal16.lerPagamentoProporcional("cs_test_1")).resolves.toBe("pago");
  });

  it.each([
    [{ status: "open", payment_status: "unpaid" }, "pendente"],
    [{ status: "complete", payment_status: "unpaid", payment_intent: { status: "requires_action" } }, "pendente"],
    [{ status: "complete", payment_status: "unpaid", payment_intent: { status: "processing" } }, "pendente"],
    [{ status: "complete", payment_status: "unpaid", payment_intent: { status: "requires_payment_method" } }, "encerrado"],
    [{ status: "expired", payment_status: "unpaid", payment_intent: null }, "encerrado"],
  ])("⭐ Prorated adjustment %j → %s with expanded PaymentIntent", async (bodyLocal6, expectedLocal2) => {
    const { adaptador: adapterLocal17, chamadas: callsLocal16 } = mount({ "GET /checkout/sessions/cs_test_1": { corpo: bodyLocal6 } });
    await expect(adapterLocal17.lerPagamentoProporcional("cs_test_1")).resolves.toBe(expectedLocal2);
    expect(callsLocal16[0]?.url.searchParams.get("expand[]")).toBe("payment_intent");
  });

  it("⭐ #2609 Expiration POST /checkout/sessions/{id}/expire invalidates the provider link", async () => {
    const { adaptador: adapterLocal18, chamadas: callsLocal17 } = mount({ "POST /checkout/sessions/cs_aberta/expire": { corpo: { id: "cs_aberta", status: "expired" } } });
    await adapterLocal18.expirarSessao("cs_aberta");
    expect(callsLocal17.map((c) => c.rota)).toEqual(["POST /checkout/sessions/cs_aberta/expire"]);
  });

  it("⭐ #2609 Already expired 404 is desired; non-Stripe-checkout IDs reject before calling (422)", async () => {
    const { adaptador: adapterLocal19 } = mount({
      "POST /checkout/sessions/cs_aberta/expire": {
        status: 404,
        corpo: { error: { type: "invalid_request_error", code: "resource_missing", message: "No such checkout session" } },
      },
    });
    await expect(adapterLocal19.expirarSessao("cs_aberta")).resolves.toBeUndefined();
    await expect(adapterLocal19.expirarSessao("pay_1")).rejects.toMatchObject({ status: 422, codigo: "sessao_de_outro_provedor" });
  });

  it("#2609 Provider 5xx while expiring propagates so callers cannot assume the link died", async () => {
    const { adaptador: adapterLocal20 } = mount({
      "POST /checkout/sessions/cs_aberta/expire": { status: 500, corpo: { error: { type: "api_error", message: "boom" } } },
    });
    await expect(adapterLocal20.expirarSessao("cs_aberta")).rejects.toMatchObject({ status: 500, transitorio: true });
  });

  it("A free trial ≥ 48 h + 10 min uses trial_end; exactly 48 h does not because clocks/retries consume margin", async () => {
    const now = new Date("2026-10-01T12:00:00Z").getTime();
    const LIMIT_S = 48 * 3600 + 10 * 60;
    const withLocal = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": SESSION });
    await withLocal.adaptador.iniciarAssinatura({ ...base, trialAte: new Date(now + LIMIT_S * 1000) });
    expect(withLocal.chamadas[1]?.corpo.get("subscription_data[trial_end]")).toBe(String(Math.floor(now / 1000) + LIMIT_S));
    const without = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": SESSION });
    await without.adaptador.iniciarAssinatura({ ...base, trialAte: new Date(now + 48 * 3600_000) });
    expect(without.chamadas[1]?.corpo.has("subscription_data[trial_end]")).toBe(false);
  });

  it("Annual plans use interval=year", async () => {
    const { adaptador: adapterLocal21, chamadas: callsLocal18 } = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": SESSION });
    await adapterLocal21.iniciarAssinatura({ ...base, plano: { ...PLAN, intervalo: "ano" } });
    expect(callsLocal18[1]?.corpo.get("line_items[0][price_data][recurring][interval]")).toBe("year");
  });

  it("An existing resource_already_exists product updates its name and continues", async () => {
    const { adaptador: adapterLocal22, chamadas: callsLocal19 } = mount({
      "POST /products": { status: 400, corpo: { error: { code: "resource_already_exists" } } },
      [`POST /products/${PRODUCT}`]: { corpo: { id: PRODUCT } },
      "POST /checkout/sessions": SESSION,
    });
    await adapterLocal22.iniciarAssinatura(base);
    expect(callsLocal19.map((c) => c.rota)).toEqual(["POST /products", `POST /products/${PRODUCT}`, "POST /checkout/sessions"]);
    expect(callsLocal19[1]?.corpo.get("name")).toBe("Pro");
  });

  it("⭐ Checkout outage retries 3 times with the SAME Idempotency-Key, then throws transient failure", async () => {
    const { adaptador: adapterLocal23, chamadas: callsLocal20 } = mount({ "POST /products": { corpo: { id: PRODUCT } }, "POST /checkout/sessions": { status: 502 } });
    const errorLocal3 = await adapterLocal23.iniciarAssinatura(base).catch((e: unknown) => e);
    expect(errorLocal3).toMatchObject({ status: 502, transitorio: true });
    const keys = callsLocal20.filter((c) => c.rota === "POST /checkout/sessions").map((c) => c.headers.get("idempotency-key"));
    expect(keys).toEqual(Array(3).fill(`${base.chaveIdempotencia}:checkout`));
  });
});

describe("Read status", () => {
  type Subscription = Omit<typeof objetos.assinatura, "trial_end" | "ended_at" | "cancel_at"> & {
    trial_end: number | null;
    ended_at: number | null;
    cancel_at: number | null;
  };
  type Invoice = typeof objetos.fatura;
  const sub = (o: Partial<Subscription> & { id?: string }): Subscription => ({ ...objetos.assinatura, ...o });
  const invoice = (o: Partial<Invoice>): Invoice => ({ ...objetos.fatura, ...o });
  const list = (...data: unknown[]) => ({ corpo: { object: "list", data, has_more: false } });
  const END_OF_ITEM = new Date(1792592000 * 1000);

  function read(subscriptions: Subscription[], paidItems: Invoice[], open: Invoice[] = [], uncollectibleItems: Invoice[] = []) {
    return mount({
      "GET /subscriptions": list(...subscriptions),
      "GET /invoices": (url) => {
        const status = url.searchParams.get("status");
        return status === "paid" ? list(...paidItems) : status === "uncollectible" ? list(...uncollectibleItems) : list(...open);
      },
    });
  }

  it("⭐ Paid active: exists, current, period end equals ITEM current_period_end", async () => {
    const { adaptador: adapterLocal24, chamadas: callsLocal21 } = read([sub({})], [invoice({})]);
    expect(await adapterLocal24.lerSituacao({ clienteRef: "cus_QfixtureCliente" })).toEqual({
      assinaturaRef: "sub_1QfixtureAtiva",
      existe: true,
      assinaturasVivas: 1,
      cancelada: false,
      cancelaNoFim: false,
      emAtraso: false,
      vencidaDesde: null,
      proximoVencimento: END_OF_ITEM,
      periodoPagoDesde: new Date(1790000000 * 1000),
      jaPagou: true,
      emTesteNoProvedorAte: null,
      pagamentoSemAssinaturaViva: false,
      linkDePagamento: null,
      precoCents: 4990,
      statusBruto: "active",
    });
    const subs = callsLocal21.find((c) => c.rota === "GET /subscriptions");
    expect(Object.fromEntries(subs?.url.searchParams ?? [])).toEqual({ customer: "cus_QfixtureCliente", status: "all", limit: "10" });
  });

  it.each(["past_due", "unpaid", "paused"])("%s: exists and is overdue", async (status) => {
    const s = await read([sub({ status })], [invoice({})]).adaptador.lerSituacao({ clienteRef: "cus_QfixtureCliente" });
    expect(s).toMatchObject({ existe: true, emAtraso: true, vencidaDesde: null });
  });

  it("⭐ unpaid without an open invoice but with an UNCOLLECTIBLE invoice uses its still-payable page link", async () => {
    const uncollectible = invoice({ id: "in_incobravel", amount_paid: 0, hosted_invoice_url: "https://invoice.stripe.com/i/incobravel" });
    const s = await read([sub({ status: "unpaid" })], [invoice({})], [], [uncollectible]).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ emAtraso: true, linkDePagamento: "https://invoice.stripe.com/i/incobravel" });
  });

  it("paused without invoices is overdue without a link; the portal is the path", async () => {
    const s = await read([sub({ status: "paused" })], [invoice({})], [], []).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ emAtraso: true, linkDePagamento: null });
  });

  it("Current state does not query uncollectible invoices", async () => {
    const { adaptador: adapterLocal25, chamadas: callsLocal22 } = read([sub({})], [invoice({})]);
    await adapterLocal25.lerSituacao({ clienteRef: "c" });
    expect(callsLocal22.some((c) => c.url.searchParams.get("status") === "uncollectible")).toBe(false);
  });

  it("⭐ Non-https hosted_invoice_url → null linkDePagamento, never href or email button", async () => {
    const tampered = invoice({ id: "in_x", amount_paid: 0, hosted_invoice_url: "javascript:alert(1)" });
    const s = await read([sub({ status: "past_due" })], [invoice({})], [tampered]).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s.linkDePagamento).toBeNull();
  });

  it("⭐ active with a valid open boleto is CURRENT and links the oldest invoice", async () => {
    const newLocal = invoice({ id: "in_nova", created: 1790000900, amount_paid: 0, hosted_invoice_url: "https://invoice.stripe.com/i/nova" });
    const old = invoice({ id: "in_velha", created: 1790000500, amount_paid: 0, hosted_invoice_url: "https://invoice.stripe.com/i/velha" });
    const s = await read([sub({})], [invoice({})], [newLocal, old]).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ emAtraso: false, existe: true, linkDePagamento: "https://invoice.stripe.com/i/velha" });
  });

  it("incomplete first-payment-pending does not exist for access but counts as live", async () => {
    const s = await read([sub({ status: "incomplete" })], []).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ existe: false, assinaturasVivas: 1, emAtraso: false, cancelada: false, proximoVencimento: null, jaPagou: false });
  });

  it("trialing does not exist for access; its trial end becomes emTesteNoProvedorAte", async () => {
    const s = await read([sub({ status: "trialing", trial_end: 1791000000 })], []).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ existe: false, assinaturasVivas: 1, emTesteNoProvedorAte: new Date(1791000000 * 1000), proximoVencimento: new Date(1791000000 * 1000) });
  });

  it("A R$ 0 trial invoice does not count toward jaPagou", async () => {
    const s = await read([sub({ status: "trialing", trial_end: 1791000000 })], [invoice({ amount_paid: 0 })]).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s.jaPagou).toBe(false);
  });

  it("⭐ Auto-canceled + paid resubscription + old open invoice → active with open invoices from the NEW subscription", async () => {
    const oldLocal = sub({ id: "sub_velha", status: "canceled", created: 1780000000, ended_at: 1785000000 });
    const newLocal2 = sub({ id: "sub_nova", created: 1790000000 });
    const { adaptador: adapterLocal26, chamadas: callsLocal23 } = read([oldLocal, newLocal2], [invoice({ parent: { type: "subscription_details", subscription_details: { subscription: "sub_nova", metadata: {} } } })]);
    const s = await adapterLocal26.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ assinaturaRef: "sub_nova", existe: true, emAtraso: false, cancelada: false, assinaturasVivas: 1, linkDePagamento: null });
    const openLocal = callsLocal23.find((c) => c.rota === "GET /invoices" && c.url.searchParams.get("status") === "open");
    expect(openLocal?.url.searchParams.get("subscription")).toBe("sub_nova");
  });

  it("Only canceled subscriptions: canceled without a link or open-invoice request", async () => {
    const { adaptador: adapterLocal27, chamadas: callsLocal24 } = read([sub({ status: "canceled", ended_at: 1795000000 })], [invoice({})]);
    const s = await adapterLocal27.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ cancelada: true, existe: false, assinaturaRef: "sub_1QfixtureAtiva", linkDePagamento: null, proximoVencimento: null, statusBruto: "canceled:encerrada" });
    expect(callsLocal24.some((c) => c.url.searchParams.get("status") === "open")).toBe(false);
  });

  it("cancel_at_period_end or cancel_at set cancelaNoFim while the subscription remains live", async () => {
    expect(await read([sub({ cancel_at_period_end: true })], [invoice({})]).adaptador.lerSituacao({ clienteRef: "c" })).toMatchObject({ cancelaNoFim: true, existe: true, statusBruto: "active:cancela_no_fim" });
    expect(await read([sub({ cancel_at: 1792592000 })], [invoice({})]).adaptador.lerSituacao({ clienteRef: "c" })).toMatchObject({ cancelaNoFim: true });
  });

  it("Customer without any subscription", async () => {
    expect(await read([], []).adaptador.lerSituacao({ clienteRef: "c" })).toMatchObject({ assinaturaRef: null, existe: false, cancelada: false, assinaturasVivas: 0, statusBruto: "sem_assinatura" });
  });

  it("Paying an invoice AFTER subscription termination sets pagamentoSemAssinaturaViva; earlier payment does not", async () => {
    const closed = sub({ id: "sub_fim", status: "canceled", ended_at: 1790000000 });
    const paid = (paidIn: number) => invoice({ status_transitions: { paid_at: paidIn }, parent: { type: "subscription_details", subscription_details: { subscription: "sub_fim", metadata: {} } } });
    expect((await read([closed], [paid(1790000500)]).adaptador.lerSituacao({ clienteRef: "c" })).pagamentoSemAssinaturaViva).toBe(true);
    expect((await read([closed], [paid(1789999000)]).adaptador.lerSituacao({ clienteRef: "c" })).pagamentoSemAssinaturaViva).toBe(false);
  });

  it("Two live subscriptions count as 2 and the newest is primary", async () => {
    const s = await read([sub({ id: "sub_a", created: 1780000000 }), sub({ id: "sub_b", created: 1790000000 })], [invoice({})]).adaptador.lerSituacao({ clienteRef: "c" });
    expect(s).toMatchObject({ assinaturasVivas: 2, assinaturaRef: "sub_b" });
  });

  it("Unexpected shape without items → resposta_invalida, not transient", async () => {
    const { items: _withoutItems, ...broken } = objetos.assinatura;
    const errorLocal4 = await mount({ "GET /subscriptions": list(broken), "GET /invoices": list() }).adaptador.lerSituacao({ clienteRef: "c" }).catch((e: unknown) => e);
    expect(errorLocal4).toMatchObject({ codigo: "resposta_invalida", transitorio: false });
  });

  it("Without a key → credencialInvalida; synchronization records credencial_invalida without calling", async () => {
    const { adaptador: adapterLocal28, chamadas: callsLocal25 } = mount({}, { lerChave: async () => null });
    expect(await adapterLocal28.lerSituacao({ clienteRef: "c" }).catch((e: unknown) => e)).toMatchObject({ codigo: "sem_chave", credencialInvalida: true });
    expect(callsLocal25).toHaveLength(0);
  });

  it("Persistent 503 → transient ErroDoProvedor with state intact and drain retry", async () => {
    const errorLocal5 = await mount({ "GET /subscriptions": { status: 503 }, "GET /invoices": { status: 503 } }).adaptador.lerSituacao({ clienteRef: "c" }).catch((e: unknown) => e);
    expect(errorLocal5).toBeInstanceOf(ErroDoProvedor);
    expect(errorLocal5).toMatchObject({ transitorio: true });
  });
});

describe("Change plan, cancel at end, prepare webhook and portal", () => {
  const NEW = { id: "33333333-3333-4333-8333-333333333333", nome: "Max", precoCents: 9990, moeda: "BRL" as const, intervalo: "mes" as const };
  const PRODUCT_NEW = `dc_plano_${NEW.id}`;
  const URL_OF_WEBHOOK = "https://crm.example.com/api/v1/webhooks/cobranca/stripe";

  it("⭐ Plan change updates the SAME item price without new proration and preserves the anchor", async () => {
    const { adaptador: adapterLocal29, chamadas: callsLocal26 } = mount({
      "GET /subscriptions/sub_1QfixtureAtiva": { corpo: objetos.assinatura },
      "POST /products": { corpo: { id: PRODUCT_NEW } },
      "POST /subscriptions/sub_1QfixtureAtiva": { corpo: objetos.assinatura },
    });
    await adapterLocal29.trocarPlano({ assinaturaRef: "sub_1QfixtureAtiva", plano: NEW });
    const post = callsLocal26.find((c) => c.rota === "POST /subscriptions/sub_1QfixtureAtiva");
    expect(Object.fromEntries(post?.corpo ?? [])).toEqual({
      "items[0][id]": "si_QfixtureItem",
      "items[0][price_data][currency]": "brl",
      "items[0][price_data][unit_amount]": "9990",
      "items[0][price_data][recurring][interval]": "month",
      "items[0][price_data][product]": PRODUCT_NEW,
      proration_behavior: "none",
      "metadata[plano_id]": NEW.id,
    });
  });

  it("⭐ Changing to a euro plan (migration 9332) sends its currency to the subscription", async () => {
    const { adaptador: adapterLocal30, chamadas: callsLocal27 } = mount({
      "GET /subscriptions/sub_1QfixtureAtiva": { corpo: objetos.assinatura },
      "POST /products": { corpo: { id: PRODUCT_NEW } },
      "POST /subscriptions/sub_1QfixtureAtiva": { corpo: objetos.assinatura },
    });
    await adapterLocal30.trocarPlano({ assinaturaRef: "sub_1QfixtureAtiva", plano: { ...NEW, moeda: "EUR" } });
    const post = callsLocal27.find((c) => c.rota === "POST /subscriptions/sub_1QfixtureAtiva");
    expect(Object.fromEntries(post?.corpo ?? [])).toMatchObject({ "items[0][price_data][currency]": "eur" });
  });

  it("Plan change on a terminated subscription propagates nontransient Stripe rejection", async () => {
    const errorLocal6 = await mount({
      "GET /subscriptions/sub_x": { corpo: { ...objetos.assinatura, id: "sub_x", status: "canceled" } },
      "POST /products": { corpo: { id: PRODUCT_NEW } },
      "POST /subscriptions/sub_x": { status: 400, corpo: { error: { type: "invalid_request_error" } } },
    }).adaptador.trocarPlano({ assinaturaRef: "sub_x", plano: NEW }).catch((e: unknown) => e);
    expect(errorLocal6).toMatchObject({ status: 400, transitorio: false });
  });

  it("Subscription without an item → assinatura_sem_item without modifications", async () => {
    const { adaptador: adapterLocal31, chamadas: callsLocal28 } = mount({ "GET /subscriptions/sub_x": { corpo: { ...objetos.assinatura, items: { data: [] } } } });
    expect(await adapterLocal31.trocarPlano({ assinaturaRef: "sub_x", plano: NEW }).catch((e: unknown) => e)).toMatchObject({ codigo: "assinatura_sem_item" });
    expect(callsLocal28.filter((c) => c.rota.startsWith("POST"))).toHaveLength(0);
  });

  it("cancelarNoFim marks cancel_at_period_end with access until paid-period end (D-14)", async () => {
    const { adaptador: adapterLocal32, chamadas: callsLocal29 } = mount({ "POST /subscriptions/sub_x": { corpo: objetos.assinatura } });
    await adapterLocal32.cancelarNoFim("sub_x");
    expect(Object.fromEntries(callsLocal29[0]?.corpo ?? [])).toEqual({ cancel_at_period_end: "true" });
    expect(callsLocal29[0]?.headers.get("idempotency-key")).toBe("idem-fixa");
  });

  function accountWithState(initial: Array<{ id: string; url: string; metadata: Record<string, string> }>) {
    const endpoints = [...initial];
    const portals: Array<{ id: string; metadata: Record<string, string> }> = [];
    let seq = 0;
    const fetchWithState: typeof fetch = async (entryLocal, init) => {
      const url = new URL(String(entryLocal));
      const path = url.pathname.replace(/^\/v1/, "");
      const methodLocal = init?.method ?? "GET";
      const bodyLocal7 = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
      if (methodLocal === "GET" && path === "/webhook_endpoints") return Response.json({ object: "list", data: endpoints });
      if (methodLocal === "POST" && path === "/webhook_endpoints") {
        seq += 1;
        const e = { id: `we_${seq}`, url: bodyLocal7.get("url") ?? "", metadata: { cobranca_do_revendedor: bodyLocal7.get("metadata[cobranca_do_revendedor]") ?? "" } };
        endpoints.push(e);
        return Response.json({ ...e, secret: `whsec_novo${seq}` });
      }
      if (methodLocal === "DELETE" && path.startsWith("/webhook_endpoints/")) {
        const id = path.split("/")[2];
        const i = endpoints.findIndex((e) => e.id === id);
        if (i < 0) return Response.json({ error: { code: "resource_missing", type: "invalid_request_error" } }, { status: 404 });
        endpoints.splice(i, 1);
        return Response.json({ id, deleted: true });
      }
      if (methodLocal === "GET" && path === "/billing_portal/configurations") return Response.json({ object: "list", data: portals });
      if (methodLocal === "POST" && path === "/billing_portal/configurations") {
        const p = { id: `bpc_${portals.length + 1}`, metadata: { cobranca_do_revendedor: bodyLocal7.get("metadata[cobranca_do_revendedor]") ?? "" } };
        portals.push(p);
        return Response.json(p);
      }
      if (methodLocal === "POST" && path.startsWith("/billing_portal/configurations/")) return Response.json({ id: path.split("/")[3] });
      if (methodLocal === "POST" && path === "/billing_portal/sessions") {
        return Response.json({ url: `https://billing.stripe.com/p/session/${bodyLocal7.get("configuration")}` });
      }
      return Response.json({ error: { code: `rota_nao_declarada:${methodLocal} ${path}` } }, { status: 404 });
    };
    const adapterLocal33 = criarAdaptadorStripe({ lerChave: async () => KEY_TEST, fetch: fetchWithState, esperar: async () => undefined, marca: BRAND });
    return { adaptador: adapterLocal33, endpoints, portais: portals };
  }

  async function prepare(a: ReturnType<typeof criarAdaptadorStripe>, url = URL_OF_WEBHOOK) {
    const r = await a.prepararWebhook(url, "dono@example.com");
    if ("manual" in r) throw new Error("stripe não devolve manual");
    return r;
  }

  it("⭐ Preparing and confirming a webhook is idempotent: ONE own endpoint remains, preserving foreign and OTHER-installation endpoints", async () => {
    const unrelated = { id: "we_alheio", url: "https://outro.example.com/hook", metadata: {} };
    const ofStaging = {
      id: "we_homolog",
      url: "https://homolog.example.com/api/v1/webhooks/cobranca/stripe",
      metadata: { cobranca_do_revendedor: "f0f0f0f0f0f0f0f0" },
    };
    const ourOfBefore = { id: "we_nosso_antes", url: "https://crm.example.com/api/v1/webhooks/cobranca/stripe", metadata: { cobranca_do_revendedor: BRAND } };
    const account = accountWithState([unrelated, ofStaging, ourOfBefore]);
    const firstLocal = await prepare(account.adaptador);
    expect(firstLocal.segredo).toBe("whsec_novo1");
    await firstLocal.confirmar();
    const secondLocal = await prepare(account.adaptador);
    expect(secondLocal.segredo).toBe("whsec_novo2");
    await secondLocal.confirmar();
    expect(account.endpoints.map((e) => e.id)).toEqual(["we_alheio", "we_homolog", "we_2"]);
    expect(account.portais).toHaveLength(1);
  });

  it("⭐ Without confirmation, the old endpoint remains valid; undo deletes only the NEW one", async () => {
    const ourOfBeforeLocal = { id: "we_nosso_antes", url: URL_OF_WEBHOOK, metadata: { cobranca_do_revendedor: BRAND } };
    const accountLocal = accountWithState([ourOfBeforeLocal]);
    const prepared = await prepare(accountLocal.adaptador);
    expect(accountLocal.endpoints.map((e) => e.id)).toEqual(["we_nosso_antes", "we_1"]);
    await prepared.desfazer();
    expect(accountLocal.endpoints.map((e) => e.id)).toEqual(["we_nosso_antes"]);
    await expect(prepared.desfazer()).resolves.toBeUndefined();
    expect(accountLocal.endpoints.map((e) => e.id)).toEqual(["we_nosso_antes"]);
  });

  it("removerWebhooks deletes this installation's endpoints and returns the count, cleaning test-mode endpoints on publication", async () => {
    const unrelatedLocal = { id: "we_alheio", url: "https://outro.example.com/hook", metadata: {} };
    const accountLocal2 = accountWithState([unrelatedLocal, { id: "we_nosso", url: URL_OF_WEBHOOK, metadata: { cobranca_do_revendedor: BRAND } }]);
    expect(await accountLocal2.adaptador.removerWebhooks(URL_OF_WEBHOOK)).toBe(1);
    expect(accountLocal2.endpoints.map((e) => e.id)).toEqual(["we_alheio"]);
  });

  it("⭐ clienteExiste: 200 → true; another account's resource_missing 404 → false; 503 propagates", async () => {
    expect(await mount({ "GET /customers/cus_1": { corpo: { id: "cus_1", object: "customer" } } }).adaptador.clienteExiste("cus_1")).toBe(true);
    expect(
      await mount({ "GET /customers/cus_1": { status: 404, corpo: { error: { code: "resource_missing" } } } }).adaptador.clienteExiste("cus_1"),
    ).toBe(false);
    const errorLocal7 = await mount({ "GET /customers/cus_1": { status: 503 } }).adaptador.clienteExiste("cus_1").catch((e: unknown) => e);
    expect(errorLocal7).toMatchObject({ transitorio: true });
  });

  it("⭐ Portal failure leaves NO orphan endpoint because nothing is created", async () => {
    const { adaptador: adapterLocal34, chamadas: callsLocal30 } = mount({
      "GET /billing_portal/configurations": { corpo: { object: "list", data: [] } },
      "POST /billing_portal/configurations": { status: 403, corpo: { error: { code: "permission_error" } } },
      "POST /webhook_endpoints": { corpo: { id: "we_new", secret: "whsec_x" } },
    });
    await expect(adapterLocal34.prepararWebhook(URL_OF_WEBHOOK, "dono@example.com")).rejects.toBeDefined();
    expect(callsLocal30.some((c) => c.rota === "POST /webhook_endpoints")).toBe(false);
  });

  it("⭐ Creates BEFORE deleting with correct events and pinned version, never invoice.created", async () => {
    const { adaptador: adapterLocal35, chamadas: callsLocal31 } = mount({
      "GET /webhook_endpoints": { corpo: { object: "list", data: [{ id: "we_old", url: URL_OF_WEBHOOK, metadata: {} }] } },
      "POST /webhook_endpoints": { corpo: { id: "we_new", secret: "whsec_x" } },
      "DELETE /webhook_endpoints/we_old": { corpo: { id: "we_old", deleted: true } },
      "GET /billing_portal/configurations": { corpo: { object: "list", data: [] } },
      "POST /billing_portal/configurations": { corpo: { id: "bpc_1" } },
    });
    await (await prepare(adapterLocal35)).confirmar();
    const routesLocal2 = callsLocal31.map((c) => c.rota);
    expect(routesLocal2.indexOf("POST /webhook_endpoints")).toBeLessThan(routesLocal2.indexOf("DELETE /webhook_endpoints/we_old"));
    const createLocal = callsLocal31.find((c) => c.rota === "POST /webhook_endpoints");
    expect(createLocal?.corpo.getAll("enabled_events[0]")).toEqual(["checkout.session.completed"]);
    expect([...(createLocal?.corpo ?? [])].filter(([k]) => k.startsWith("enabled_events")).map(([, v]) => v)).toEqual([
      "checkout.session.completed",
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "customer.subscription.paused",
      "customer.subscription.resumed",
      "invoice.paid",
      "invoice.payment_failed",
    ]);
    expect(createLocal?.corpo.get("api_version")).toBe(STRIPE_VERSION);
    expect(createLocal?.corpo.get("url")).toBe(URL_OF_WEBHOOK);
    const portal = callsLocal31.find((c) => c.rota === "POST /billing_portal/configurations");
    expect(Object.fromEntries(portal?.corpo ?? [])).toMatchObject({
      "features[payment_method_update][enabled]": "true",
      "features[invoice_history][enabled]": "true",
      "features[subscription_cancel][enabled]": "true",
      "features[subscription_cancel][mode]": "at_period_end",
      "features[subscription_update][enabled]": "false",
      "metadata[cobranca_do_revendedor]": BRAND,
    });
  });

  it("Creation response without a whsec_ secret → resposta_invalida without deletion", async () => {
    const { adaptador: adapterLocal36, chamadas: callsLocal32 } = mount({
      "GET /webhook_endpoints": { corpo: { object: "list", data: [{ id: "we_old", url: URL_OF_WEBHOOK, metadata: {} }] } },
      "POST /webhook_endpoints": { corpo: { id: "we_new" } },
      "GET /billing_portal/configurations": { corpo: { object: "list", data: [] } },
      "POST /billing_portal/configurations": { corpo: { id: "bpc_1" } },
    });
    expect(await prepare(adapterLocal36).catch((e: unknown) => e)).toMatchObject({ codigo: "resposta_invalida" });
    expect(callsLocal32.some((c) => c.rota.startsWith("DELETE"))).toBe(false);
  });

  it("Portal uses OUR no-plan-change configuration, creating it before the session if absent", async () => {
    const accountLocal3 = accountWithState([]);
    const url = await accountLocal3.adaptador.urlDeGerenciar({ clienteRef: "cus_1", urlDeVolta: "https://crm.example.com/app/settings/billing" });
    expect(url).toBe("https://billing.stripe.com/p/session/bpc_1");
    expect(await accountLocal3.adaptador.urlDeGerenciar({ clienteRef: "cus_1", urlDeVolta: "https://crm.example.com/x" })).toBe(url);
    expect(accountLocal3.portais).toHaveLength(1);
  });
});
