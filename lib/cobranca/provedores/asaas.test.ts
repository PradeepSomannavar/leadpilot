import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { formatadorDeData } from "@/lib/cobranca/fuso";

import { ErroDoProvedor, type AdaptadorDeCobranca } from "./contrato";
import {
  ASAAS_API_BASE,
  criarAdaptadorAsaas,
  erroDoAsaas,
  modoDaChaveAsaas,
  dataCivilEmSaoPaulo,
  fimDoDiaEmSaoPaulo,
  somarCiclo,
  verificarWebhookAsaas,
  EVENTOS_DO_WEBHOOK_ASAAS,
  type DependenciasDoAsaas,
} from "./asaas";

const KEY_SANDBOX = ["$aact", "hmlg", "000ChaveDeMentiraDoSandbox00"].join("_");
const KEY_PRODUCTION = ["$aact", "prod", "000ChaveDeMentiraDaProducao0"].join("_");
const KEY_WITHOUT_ENVIRONMENT = ["$aact", "YTU5YTE0M2M2N2I4MTliNzk0YTI5N2U5MzdjNWZmNDQ"].join("_");
const BRAND = "a1b2c3d4e5f60718";
const NOW = new Date("2026-10-05T15:00:00Z");
const CUSTOMER = "cus_000005219613";
const ORG = "6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";

type ResponseLocal = { status?: number; corpo?: unknown; headers?: Record<string, string> } | "rede_caiu" | "html";
type Reply = ResponseLocal | ResponseLocal[] | ((url: URL, bodyLocal: unknown) => ResponseLocal);
type Call = { rota: string; url: URL; headers: Headers; corpo: unknown };

function asaasFake(routes: Record<string, Reply>) {
  routes = { "PUT /payments/pay_1": { corpo: {} }, "PUT /payments/pay_v": { corpo: {} }, ...routes };
  const queues = new Map<string, Reply>(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));
  const callsLocal: Call[] = [];
  const fetchFake: typeof fetch = async (entry, init) => {
    const url = new URL(entry instanceof Request ? entry.url : String(entry));
    const route = `${init?.method ?? "GET"} ${url.pathname.replace(/^\/v3/, "")}`;
    const bodyLocal2: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    callsLocal.push({ rota: route, url, headers: new Headers(init?.headers), corpo: bodyLocal2 });
    const r = queues.get(route);
    const response = typeof r === "function" ? r(url, bodyLocal2) : Array.isArray(r) ? (r.length > 1 ? r.shift() : r[0]) : r;
    if (response === undefined) return Response.json({ errors: [{ code: "rota_nao_declarada" }] }, { status: 404 });
    if (response === "rede_caiu") throw new TypeError("fetch failed");
    if (response === "html") return new Response("<html>proxy</html>", { status: 200, headers: { "content-type": "text/html" } });
    return Response.json(response.corpo ?? {}, { status: response.status ?? 200, headers: response.headers });
  };
  return { fetchFalso: fetchFake, chamadas: callsLocal };
}

function mount(routesLocal: Record<string, Reply>, extra: Partial<DependenciasDoAsaas> = {}) {
  const { fetchFalso: fetchFakeLocal, chamadas: callsLocal2 } = asaasFake(routesLocal);
  const waits: number[] = [];
  const adapter = criarAdaptadorAsaas({
    lerChave: async () => KEY_SANDBOX,
    fetch: fetchFakeLocal,
    esperar: async (ms) => {
      waits.push(ms);
    },
    agora: () => NOW,
    marca: BRAND,
    ...extra,
  });
  return { adaptador: adapter, chamadas: callsLocal2, esperas: waits };
}

const list = (...data: unknown[]): ResponseLocal => ({
  corpo: { object: "list", hasMore: false, totalCount: data.length, limit: 100, offset: 0, data },
});
const CUSTOMER_OK = { corpo: { object: "customer", id: CUSTOMER, deleted: false } };
const ROUTE_OF_CUSTOMER = `GET /customers/${CUSTOMER}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Asaas transport", () => {
  it("⭐ Key appears only in access_token with User-Agent; URL carries no secret", async () => {
    const { adaptador: adapterLocal, chamadas: callsLocal3 } = mount({ [ROUTE_OF_CUSTOMER]: CUSTOMER_OK });
    expect(await adapterLocal.clienteExiste(CUSTOMER)).toBe(true);
    const [c] = callsLocal3;
    expect(c?.headers.get("access_token")).toBe(KEY_SANDBOX);
    expect(c?.headers.get("authorization")).toBeNull();
    expect(c?.headers.get("user-agent")).toBe(`cobranca-do-revendedor/${BRAND}`);
    expect(`${c?.url.origin}${c?.url.pathname}`).toBe(`${ASAAS_API_BASE.teste}/customers/${CUSTOMER}`);
    expect(c?.url.search).not.toContain("aact");
  });

  it("⭐ Base follows key prefix: production keys use production API, never sandbox", async () => {
    const { adaptador: adapterLocal2, chamadas: callsLocal4 } = mount({ [ROUTE_OF_CUSTOMER]: CUSTOMER_OK }, { lerChave: async () => KEY_PRODUCTION });
    await adapterLocal2.clienteExiste(CUSTOMER);
    expect(callsLocal4[0]?.url.origin).toBe(new URL(ASAAS_API_BASE.producao).origin);
  });

  it.each([
    [KEY_SANDBOX, "teste"],
    [KEY_PRODUCTION, "producao"],
    [KEY_WITHOUT_ENVIRONMENT, null],
    [["$aact", "hmlg", "curta"].join("_"), null],
    [["sk", "test", "51HfakeKeyForUnitTests00"].join("_"), null],
    [` ${["$aact", "hmlg", "000ChaveDeMentiraDoSandbox00"].join("_")}`, null],
    ["", null],
  ])("modoDaChaveAsaas(%#) = %s", (key, mode) => {
    expect(modoDaChaveAsaas(key)).toBe(mode);
  });

  it("A missing key or environment prefix rejects credentials without network access", async () => {
    for (const keyLocal of [null, KEY_WITHOUT_ENVIRONMENT]) {
      const { adaptador: adapterLocal3, chamadas: callsLocal5 } = mount({ [ROUTE_OF_CUSTOMER]: CUSTOMER_OK }, { lerChave: async () => keyLocal });
      await expect(adapterLocal3.clienteExiste(CUSTOMER)).rejects.toMatchObject({ codigo: "sem_chave", credencialInvalida: true });
      expect(callsLocal5).toHaveLength(0);
    }
  });

  it.each([
    [401, null, { status: 401, codigo: "chave_invalida", transitorio: false, credencialInvalida: true }],
    [403, null, { status: 403, codigo: "sem_permissao", transitorio: false, credencialInvalida: true }],
    [403, { errors: [{ code: "insufficient_permission" }] }, { status: 403, codigo: "insufficient_permission", credencialInvalida: true }],
    [404, null, { status: 404, codigo: "nao_encontrado", transitorio: false, credencialInvalida: false }],
    [400, { errors: [{ code: "invalid_cpfCnpj", description: "O CPF/CNPJ informado é inválido." }] }, { status: 400, codigo: "invalid_cpfCnpj", transitorio: false }],
    [400, { errors: [{ code: "texto livre com espaço" }] }, { status: 400, codigo: "recusado", transitorio: false }],
    [429, null, { status: 429, codigo: "rate_limit", transitorio: true }],
    [503, null, { status: 503, codigo: "provedor_fora", transitorio: true }],
  ])("HTTP %i becomes the correct ErroDoProvedor", (status, bodyLocal3, expected) => {
    const error = erroDoAsaas(status, bodyLocal3);
    expect(error).toBeInstanceOf(ErroDoProvedor);
    expect(error).toMatchObject(expected);
  });

  it("⭐ Errors never contain Asaas description, which echoes payer data", () => {
    const errorLocal = erroDoAsaas(400, {
      errors: [{ code: "invalid_cpfCnpj", description: `CPF 529.982.247-25 recusado para ${KEY_SANDBOX}` }],
    });
    expect(errorLocal.message).toBe("provedor 400 invalid_cpfCnpj");
    const all = JSON.stringify({ ...errorLocal, m: errorLocal.message });
    expect(all).not.toContain("529");
    expect(all).not.toContain("aact");
  });

  it("GET: 429, 429, 200 — three attempts respecting Retry-After", async () => {
    const { adaptador: adapterLocal4, chamadas: callsLocal6, esperas: waitsLocal } = mount({
      [ROUTE_OF_CUSTOMER]: [{ status: 429, headers: { "retry-after": "1" } }, { status: 429 }, CUSTOMER_OK],
    });
    expect(await adapterLocal4.clienteExiste(CUSTOMER)).toBe(true);
    expect(callsLocal6).toHaveLength(3);
    expect(waitsLocal).toEqual([1000, 1000]);
  });

  it("Persistent 5xx stops at the third attempt and propagates transient failure", async () => {
    const { adaptador: adapterLocal5, chamadas: callsLocal7, esperas: waitsLocal2 } = mount({ [ROUTE_OF_CUSTOMER]: { status: 503 } });
    await expect(adapterLocal5.clienteExiste(CUSTOMER)).rejects.toMatchObject({ codigo: "provedor_fora", transitorio: true });
    expect(callsLocal7).toHaveLength(3);
    expect(waitsLocal2).toEqual([500, 1000]);
  });

  it("Respects Asaas RateLimit-Reset; caps huge waits at 5 s", async () => {
    const reset = mount({ [ROUTE_OF_CUSTOMER]: [{ status: 429, headers: { "ratelimit-reset": "2" } }, CUSTOMER_OK] });
    await reset.adaptador.clienteExiste(CUSTOMER);
    expect(reset.esperas).toEqual([2000]);
    const long = mount({ [ROUTE_OF_CUSTOMER]: [{ status: 429, headers: { "retry-after": "30" } }, CUSTOMER_OK] });
    await long.adaptador.clienteExiste(CUSTOMER);
    expect(long.esperas).toEqual([5000]);
  });

  it("A single network failure followed by recovery continues; ordinary 400 does not retry", async () => {
    const network = mount({ [ROUTE_OF_CUSTOMER]: ["rede_caiu", CUSTOMER_OK] });
    expect(await network.adaptador.clienteExiste(CUSTOMER)).toBe(true);
    const bad = mount({ [ROUTE_OF_CUSTOMER]: { status: 400, corpo: { errors: [{ code: "invalid_action" }] } } });
    await expect(bad.adaptador.clienteExiste(CUSTOMER)).rejects.toMatchObject({ codigo: "invalid_action" });
    expect(bad.chamadas).toHaveLength(1);
  });

  it("Non-JSON 200 becomes resposta_invalida", async () => {
    const { adaptador: adapterLocal6 } = mount({ [ROUTE_OF_CUSTOMER]: "html" });
    await expect(adapterLocal6.clienteExiste(CUSTOMER)).rejects.toMatchObject({ status: 200, codigo: "resposta_invalida" });
  });

  it("Retry logging never includes the key", async () => {
    const notice = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { adaptador: adapterLocal7 } = mount({ [ROUTE_OF_CUSTOMER]: [{ status: 503 }, CUSTOMER_OK] });
    await adapterLocal7.clienteExiste(CUSTOMER);
    const written = notice.mock.calls.flat().join(" ");
    expect(written).toContain("cobranca.asaas.nova_tentativa");
    expect(written).not.toContain(KEY_SANDBOX);
  });

  it("A base outside the official/loopback allowlist throws during construction", () => {
    expect(() =>
      criarAdaptadorAsaas({ lerChave: async () => KEY_SANDBOX, baseUrl: "https://coletor.example.com/v3", marca: BRAND }),
    ).toThrow(/rejected/);
  });

  it("⭐ With a loopback double, sandbox uses the double and production never leaves the machine", async () => {
    const doubleOk = mount({ [ROUTE_OF_CUSTOMER]: CUSTOMER_OK }, { baseUrl: "http://127.0.0.1:3995/v3" });
    await doubleOk.adaptador.clienteExiste(CUSTOMER);
    expect(doubleOk.chamadas[0]?.url.origin).toBe("http://127.0.0.1:3995");
    const real = mount({ [ROUTE_OF_CUSTOMER]: CUSTOMER_OK }, { baseUrl: "http://127.0.0.1:3995/v3", lerChave: async () => KEY_PRODUCTION });
    await expect(real.adaptador.clienteExiste(CUSTOMER)).rejects.toMatchObject({ codigo: "chave_real_fora_do_asaas" });
    expect(real.chamadas).toHaveLength(0);
  });
});

describe("Customer exists", () => {
  it("200 → true; deleted → false; 404 → false", async () => {
    expect(await mount({ [ROUTE_OF_CUSTOMER]: CUSTOMER_OK }).adaptador.clienteExiste(CUSTOMER)).toBe(true);
    const removed = { corpo: { object: "customer", id: CUSTOMER, deleted: true } };
    expect(await mount({ [ROUTE_OF_CUSTOMER]: removed }).adaptador.clienteExiste(CUSTOMER)).toBe(false);
    expect(await mount({ [ROUTE_OF_CUSTOMER]: { status: 404 } }).adaptador.clienteExiste(CUSTOMER)).toBe(false);
  });

  it("An invalid key propagates because Connections must not confuse it with a missing customer", async () => {
    await expect(mount({ [ROUTE_OF_CUSTOMER]: { status: 401 } }).adaptador.clienteExiste(CUSTOMER)).rejects.toMatchObject({
      credencialInvalida: true,
    });
  });
});

void list;

describe("Asaas civil dates", () => {
  it("⭐ '2026-10-05' lasts until 23:59:59 São Paulo = 2026-10-06T02:59:59Z; wording says 05/10", () => {
    const end = fimDoDiaEmSaoPaulo("2026-10-05");
    expect(end.toISOString()).toBe("2026-10-06T02:59:59.000Z");
    expect(formatadorDeData("en", "America/Sao_Paulo", { day: "2-digit", month: "2-digit" }).format(end)).toBe("10/05");
  });

  it("⭐ Time rollover uses the timezone table, never fixed '-3'; 2018 DST started on 04/11", () => {
    expect(fimDoDiaEmSaoPaulo("2018-11-03").toISOString()).toBe("2018-11-04T02:59:59.000Z");
    expect(fimDoDiaEmSaoPaulo("2018-11-04").toISOString()).toBe("2018-11-05T01:59:59.000Z");
  });

  it("⭐ 02:30 UTC on 06/10 is still 05/10 in São Paulo; 03:00 is 06/10 (Review Focus 5)", () => {
    expect(dataCivilEmSaoPaulo(new Date("2026-10-06T02:30:00Z"))).toBe("2026-10-05");
    expect(dataCivilEmSaoPaulo(new Date("2026-10-06T03:00:00Z"))).toBe("2026-10-06");
  });

  it.each([
    ["2026-01-31", "MONTHLY", "2026-02-28"],
    ["2028-01-31", "MONTHLY", "2028-02-29"],
    ["2026-12-15", "MONTHLY", "2027-01-15"],
    ["2026-11-30", "QUARTERLY", "2027-02-28"],
    ["2026-08-31", "BIMONTHLY", "2026-10-31"],
    ["2026-08-31", "SEMIANNUALLY", "2027-02-28"],
    ["2028-02-29", "YEARLY", "2029-02-28"],
    ["2026-10-05", "WEEKLY", "2026-10-12"],
    ["2026-12-25", "BIWEEKLY", "2027-01-08"],
  ])("⭐ Month end: %s + %s = %s without spilling into the next month", (data, cycleLocal, expectedLocal) => {
    expect(somarCiclo(data, cycleLocal)).toBe(expectedLocal);
  });

  it("31/01 monthly payment lasts until 28/02 23:59:59 in São Paulo", () => {
    expect(fimDoDiaEmSaoPaulo(somarCiclo("2026-01-31", "MONTHLY")).toISOString()).toBe("2026-03-01T02:59:59.000Z");
  });

  it.each([["2026-02-30"], ["05/10/2026"], [""]])("Impossible date %j → resposta_invalida", (data) => {
    expect(() => fimDoDiaEmSaoPaulo(data)).toThrow(ErroDoProvedor);
  });

  it("Unknown cycle → resposta_invalida, never an invented period", () => {
    expect(() => somarCiclo("2026-10-05", "DAILY")).toThrow(ErroDoProvedor);
  });
});

describe("Test key", () => {
  const EMPTY = { "GET /customers": list() };

  it("⭐ Sandbox key succeeds in test mode and goes ONLY to the sandbox base", async () => {
    const { adaptador: adapterLocal8, chamadas: callsLocal8 } = mount(EMPTY);
    expect(await adapterLocal8.testarChave()).toEqual({ ok: true, modo: "teste" });
    expect(callsLocal8.map((c) => `${c.url.origin}${c.url.pathname}${c.url.search}`)).toEqual([`${ASAAS_API_BASE.teste}/customers?limit=1`]);
  });

  it("⭐ Production key succeeds in production mode and goes ONLY to production base", async () => {
    const { adaptador: adapterLocal9, chamadas: callsLocal9 } = mount(EMPTY, { lerChave: async () => KEY_PRODUCTION });
    expect(await adapterLocal9.testarChave()).toEqual({ ok: true, modo: "producao" });
    expect(callsLocal9.map((c) => c.url.origin)).toEqual([new URL(ASAAS_API_BASE.producao).origin]);
  });

  it("A key without environment prefix, for another provider or missing returns chave_invalida WITHOUT calling Asaas", async () => {
    for (const keyLocal2 of [KEY_WITHOUT_ENVIRONMENT, ["sk", "test", "51HfakeKeyForUnitTests00"].join("_"), null]) {
      const { adaptador: adapterLocal10, chamadas: callsLocal10 } = mount(EMPTY, { lerChave: async () => keyLocal2 });
      expect(await adapterLocal10.testarChave()).toEqual({ ok: false, motivo: "chave_invalida" });
      expect(callsLocal10).toHaveLength(0);
    }
  });

  it("401 → chave_invalida; 403 → sem_permissao; persistent 5xx → provedor_fora", async () => {
    expect(await mount({ "GET /customers": { status: 401 } }).adaptador.testarChave()).toEqual({ ok: false, motivo: "chave_invalida" });
    expect(await mount({ "GET /customers": { status: 403 } }).adaptador.testarChave()).toEqual({ ok: false, motivo: "sem_permissao" });
    expect(await mount({ "GET /customers": { status: 502 } }).adaptador.testarChave()).toEqual({ ok: false, motivo: "provedor_fora" });
  });

  it("⭐ A test installation rejects a PRODUCTION key before sending it, and vice versa", async () => {
    const real = mount(EMPTY, { lerChave: async () => KEY_PRODUCTION });
    expect(await real.adaptador.testarChave({ modoExigido: "teste" })).toEqual({ ok: false, motivo: "modo_divergente", modo: "producao" });
    const sandbox = mount(EMPTY);
    expect(await sandbox.adaptador.testarChave({ modoExigido: "producao" })).toEqual({ ok: false, motivo: "modo_divergente", modo: "teste" });
    expect([...real.chamadas, ...sandbox.chamadas]).toHaveLength(0);
  });

  it("⭐ With a loopback double, a production key returns modo_divergente and never leaves the machine", async () => {
    const { adaptador: adapterLocal11, chamadas: callsLocal11 } = mount(EMPTY, { lerChave: async () => KEY_PRODUCTION, baseUrl: "http://127.0.0.1:3995/v3" });
    expect(await adapterLocal11.testarChave()).toEqual({ ok: false, motivo: "modo_divergente", modo: "producao" });
    expect(callsLocal11).toHaveLength(0);
  });
});

describe("Verify webhook", () => {
  const TOKEN = ["tok", "fixtureDoWebhookDoAsaas0000000000000000"].join("_");
  const EVENT = {
    id: "evt_05b708f961d739ea7eba7e4db318f621&368604920",
    event: "PAYMENT_RECEIVED",
    dateCreated: "2026-10-05 12:00:00",
    payment: { object: "payment", id: "pay_1", customer: CUSTOMER, value: 49.9, status: "RECEIVED", billingType: "PIX" },
  };
  const BODY = JSON.stringify(EVENT);
  const cab = (valueLocal: string) => new Headers({ "asaas-access-token": valueLocal });

  it("⭐ Correct token produces a pointer-only signal with no body content", () => {
    expect(verificarWebhookAsaas(BODY, cab(TOKEN), TOKEN)).toEqual({ eventoId: EVENT.id, tipo: "PAYMENT_RECEIVED", clienteRef: CUSTOMER });
  });

  it("⭐ A leaked token and a body claiming paid still produce pointers only (Review Focus 1)", () => {
    const lie = JSON.stringify({
      id: "evt_forjado&1",
      event: "PAYMENT_RECEIVED",
      payment: { object: "payment", id: "pay_inventado", customer: CUSTOMER, status: "RECEIVED", value: 9999, paymentDate: "2026-10-05" },
      subscription: { id: "sub_x", status: "ACTIVE", customer: CUSTOMER },
    });
    const signal = verificarWebhookAsaas(lie, cab(TOKEN), TOKEN);
    expect(Object.keys(signal ?? {}).sort()).toEqual(["clienteRef", "eventoId", "tipo"]);
    expect(JSON.stringify(signal)).not.toMatch(/9999|pay_inventado|2026-10-05|sub_x/);
  });

  it("A subscription event gets its customer from subscription.customer", () => {
    const bodyLocal4 = JSON.stringify({ id: "evt_sub_1", event: "SUBSCRIPTION_DELETED", subscription: { id: "sub_1", customer: CUSTOMER } });
    expect(verificarWebhookAsaas(bodyLocal4, cab(TOKEN), TOKEN)).toEqual({ eventoId: "evt_sub_1", tipo: "SUBSCRIPTION_DELETED", clienteRef: CUSTOMER });
  });

  it("An event without payment or subscription has null clienteRef so the route records cliente_desconhecido", () => {
    const bodyLocal5 = JSON.stringify({ id: "evt_x", event: "ACCOUNT_STATUS_UPDATED" });
    expect(verificarWebhookAsaas(bodyLocal5, cab(TOKEN), TOKEN)?.clienteRef).toBeNull();
  });

  it.each([
    ["token errado do mesmo tamanho", cab(`${TOKEN.slice(0, -1)}X`), TOKEN],
    ["⭐ token de outro tamanho (timingSafeEqual cru lançaria RangeError)", cab("curto"), TOKEN],
    ["sem header", new Headers(), TOKEN],
    ["segredo vazio nunca valida", cab(""), ""],
  ])("%s → null without throwing", (_name, headers, secret) => {
    expect(verificarWebhookAsaas(BODY, headers, secret)).toBeNull();
  });

  it.each([
    ["não é JSON", "lixo"],
    ["JSON sem id", JSON.stringify({ event: "PAYMENT_RECEIVED" })],
    ["JSON sem event", JSON.stringify({ id: "evt_1" })],
    ["⭐ com id de 5 KB", JSON.stringify({ id: "x".repeat(5_000), event: "PAYMENT_RECEIVED" })],
    ["⭐ com event fora do vocabulário do Asaas", JSON.stringify({ id: "evt_1", event: "payment_received" })],
    ["⭐ com payment.customer de 5 KB", JSON.stringify({ id: "evt_1", event: "PAYMENT_RECEIVED", payment: { customer: "x".repeat(5_000) } })],
    ["⭐ com subscription.customer de 5 KB", JSON.stringify({ id: "evt_1", event: "SUBSCRIPTION_DELETED", subscription: { customer: "x".repeat(5_000) } })],
  ])(
    "Correct token and body %s → an organization-free pointer with short stable ID, never 401 that would pause Asaas",
    (_nameLocal, bodyLocal6) => {
      const signalLocal = verificarWebhookAsaas(bodyLocal6, cab(TOKEN), TOKEN);
      expect(signalLocal?.clienteRef).toBeNull();
      expect(signalLocal?.eventoId).toMatch(/^forma:[0-9a-f]{40}$/);
      expect(signalLocal?.tipo.length).toBeLessThanOrEqual(64);
      expect(verificarWebhookAsaas(bodyLocal6, cab(TOKEN), TOKEN)?.eventoId).toBe(signalLocal?.eventoId);
    },
  );

  it("⭐ Constant time: compares both sha256 hashes with timingSafeEqual, never ===", () => {
    const source = readFileSync(join(__dirname, "asaas.ts"), "utf8");
    const bodyLocal7 = source.slice(source.indexOf("export function verificarWebhookAsaas"), source.indexOf("export function criarAdaptadorAsaas"));
    expect(bodyLocal7).toMatch(/timingSafeEqual\(createHash\("sha256"\)/);
    expect(bodyLocal7).not.toMatch(/recebido\s*[!=]==|[!=]==\s*recebido/);
  });

  it("Uses the adapter's verificarWebhook", () => {
    expect(mount({}).adaptador.verificarWebhook(BODY, cab(TOKEN), TOKEN, NOW)?.eventoId).toBe(EVENT.id);
  });
});

describe("Prepare and remove webhooks", () => {
  const URL_OF_NOTICE = "https://crm.example.com/api/v1/webhooks/cobranca/asaas";
  const NAME = `Reseller billing ${BRAND}`;
  const CREATED = { corpo: { object: "webhook", id: "wh_novo", name: NAME, url: URL_OF_NOTICE } };
  const TOKEN_43 = /^[A-Za-z0-9_-]{43}$/;
  const WITH_QUERY = /^https:\/\/crm\.example\.com\/api\/v1\/webhooks\/cobranca\/asaas\?conexao=[0-9a-f]{8}$/;

  it("⭐ Creates with all 11 events and returned token WITHOUT deleting before confirmation", async () => {
    const { adaptador: adapterLocal12, chamadas: callsLocal12 } = mount({ "POST /webhooks": CREATED });
    const preparation = await adapterLocal12.prepararWebhook(URL_OF_NOTICE, "dono@example.com");
    if (!("segredo" in preparation)) throw new Error("esperava o ramo automático");
    expect(preparation.segredo).toMatch(TOKEN_43);
    expect(Buffer.from(preparation.segredo, "base64url")).toHaveLength(32);
    expect(callsLocal12.map((c) => c.rota)).toEqual(["POST /webhooks"]);
    expect(callsLocal12[0]?.corpo).toEqual({
      name: NAME,
      url: expect.stringMatching(WITH_QUERY),
      email: "dono@example.com",
      enabled: true,
      interrupted: false,
      apiVersion: 3,
      sendType: "SEQUENTIALLY",
      authToken: preparation.segredo,
      events: [...EVENTOS_DO_WEBHOOK_ASAAS],
    });
    expect(EVENTOS_DO_WEBHOOK_ASAAS).toHaveLength(11);
  });

  it("Every connection generates a fresh token", async () => {
    const a = await mount({ "POST /webhooks": CREATED }).adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com");
    const b = await mount({ "POST /webhooks": CREATED }).adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com");
    expect("segredo" in a && "segredo" in b && a.segredo !== b.segredo).toBe(true);
  });

  it("⭐ Confirmation deletes this installation's endpoints by URL or name while sparing new and foreign endpoints; 404 succeeds", async () => {
    const { adaptador: adapterLocal13, chamadas: callsLocal13 } = mount({
      "POST /webhooks": CREATED,
      "GET /webhooks": list(
        { id: "wh_novo", name: NAME, url: URL_OF_NOTICE },
        { id: "wh_velho", name: "Outro nome", url: URL_OF_NOTICE },
        { id: "wh_marca", name: NAME, url: "https://antigo.example.com/api/v1/webhooks/cobranca/asaas" },
        { id: "wh_outra", name: "Reseller billing 0000000000000000", url: "https://homolog.example.com/x" },
      ),
      "DELETE /webhooks/wh_velho": { corpo: { deleted: true, id: "wh_velho" } },
      "DELETE /webhooks/wh_marca": { status: 404 },
    });
    const preparationLocal = await adapterLocal13.prepararWebhook(URL_OF_NOTICE, "d@example.com");
    if (!("segredo" in preparationLocal)) throw new Error("esperava o ramo automático");
    await preparationLocal.confirmar();
    expect(callsLocal13.filter((c) => c.rota.startsWith("DELETE")).map((c) => c.rota)).toEqual([
      "DELETE /webhooks/wh_velho",
      "DELETE /webhooks/wh_marca",
    ]);
  });

  it("⭐ Reconnection handles Asaas duplicate-URL refusal using ?conexao=; confirmation leaves ONE and undo preserves the previous one", async () => {
    const old = { id: "wh_velho", name: NAME, url: URL_OF_NOTICE };
    const newLocal = { id: "wh_novo", name: NAME, url: `${URL_OF_NOTICE}?conexao=aaaaaaaa` };
    const routesLocal2 = {
      "POST /webhooks": CREATED,
      "GET /webhooks": list(old, newLocal),
      "DELETE /webhooks/wh_velho": { corpo: { deleted: true } },
      "DELETE /webhooks/wh_novo": { corpo: { deleted: true } },
    };
    const a = mount(routesLocal2);
    const preparationLocal2 = await a.adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com");
    if (!("segredo" in preparationLocal2)) throw new Error("reconexão não pode cair no ramo manual");
    expect(a.chamadas[0]?.corpo).toMatchObject({ url: expect.stringMatching(WITH_QUERY) });
    await preparationLocal2.confirmar();
    expect(a.chamadas.filter((c) => c.rota.startsWith("DELETE")).map((c) => c.rota)).toEqual(["DELETE /webhooks/wh_velho"]);
    const b = mount(routesLocal2);
    const other = await b.adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com");
    if (!("segredo" in other)) throw new Error("esperava o ramo automático");
    await other.desfazer();
    expect(b.chamadas.filter((c) => c.rota.startsWith("DELETE")).map((c) => c.rota)).toEqual(["DELETE /webhooks/wh_novo"]);
  });

  it("removerWebhooks recognizes URLs with or without the connection query", async () => {
    const { adaptador: adapterLocal14, chamadas: callsLocal14 } = mount({
      "GET /webhooks": list(
        { id: "wh_1", name: "x", url: URL_OF_NOTICE },
        { id: "wh_2", name: "x", url: `${URL_OF_NOTICE}?conexao=bbbbbbbb` },
        { id: "wh_3", name: "x", url: "https://x.example.com" },
      ),
      "DELETE /webhooks/wh_1": { corpo: { deleted: true } },
      "DELETE /webhooks/wh_2": { corpo: { deleted: true } },
    });
    expect(await adapterLocal14.removerWebhooks(`${URL_OF_NOTICE}?conexao=cccccccc`)).toBe(2);
    expect(callsLocal14.filter((c) => c.rota.startsWith("DELETE"))).toHaveLength(2);
  });

  it("Undo deletes only the new endpoint", async () => {
    const { adaptador: adapterLocal15, chamadas: callsLocal15 } = mount({ "POST /webhooks": CREATED, "DELETE /webhooks/wh_novo": { corpo: { deleted: true } } });
    const preparationLocal3 = await adapterLocal15.prepararWebhook(URL_OF_NOTICE, "d@example.com");
    if (!("segredo" in preparationLocal3)) throw new Error("esperava o ramo automático");
    await preparationLocal3.desfazer();
    expect(callsLocal15.map((c) => c.rota)).toEqual(["POST /webhooks", "DELETE /webhooks/wh_novo"]);
  });

  it.each([
    [400, { errors: [{ code: "invalid_action" }] }],
    [403, null],
  ])("⭐ Definitive rejection (%i) takes the manual URL/token/events branch without deletion or repetition", async (status, bodyLocal8) => {
    const { adaptador: adapterLocal16, chamadas: callsLocal16 } = mount({ "POST /webhooks": { status, corpo: bodyLocal8 } });
    expect(await adapterLocal16.prepararWebhook(URL_OF_NOTICE, "d@example.com")).toEqual({
      manual: { url: expect.stringMatching(WITH_QUERY), segredo: expect.stringMatching(TOKEN_43), eventos: [...EVENTOS_DO_WEBHOOK_ASAAS] },
    });
    expect(callsLocal16).toHaveLength(1);
  });

  it("401 propagates as invalid credentials; a wrong key is not a manual walkthrough", async () => {
    await expect(
      mount({ "POST /webhooks": { status: 401 } }).adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com"),
    ).rejects.toMatchObject({ credencialInvalida: true });
  });

  it("⭐ POST retries neither 5xx nor network failures without idempotency, but retries 429", async () => {
    const outside = mount({ "POST /webhooks": { status: 503 } });
    await expect(outside.adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com")).rejects.toMatchObject({ transitorio: true });
    expect(outside.chamadas).toHaveLength(1);
    const networkLocal = mount({ "POST /webhooks": ["rede_caiu", CREATED] });
    await expect(networkLocal.adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com")).rejects.toMatchObject({ codigo: "sem_resposta" });
    expect(networkLocal.chamadas).toHaveLength(1);
    const limitLocal = mount({ "POST /webhooks": [{ status: 429 }, CREATED] });
    expect("segredo" in (await limitLocal.adaptador.prepararWebhook(URL_OF_NOTICE, "d@example.com"))).toBe(true);
    expect(limitLocal.chamadas).toHaveLength(2);
  });

  it("removerWebhooks returns the deletion count", async () => {
    const { adaptador: adapterLocal17 } = mount({
      "GET /webhooks": list({ id: "wh_1", name: NAME, url: URL_OF_NOTICE }, { id: "wh_2", name: "x", url: "https://x.example.com" }),
      "DELETE /webhooks/wh_1": { corpo: { deleted: true } },
    });
    expect(await adapterLocal17.removerWebhooks(URL_OF_NOTICE)).toBe(1);
  });
});

describe("Ensure customer", () => {
  const ORG_DATA = { id: ORG, nome: "Clínica Exemplo Ltda", email: "financeiro@example.com", documento: "11.222.333/0001-81" };

  it("⭐ Reuses an existing externalReference customer without POST", async () => {
    const { adaptador: adapterLocal18, chamadas: callsLocal17 } = mount({ "GET /customers": list({ object: "customer", id: CUSTOMER, deleted: false }) });
    expect(await adapterLocal18.garantirCliente(ORG_DATA)).toBe(CUSTOMER);
    expect(callsLocal17.map((c) => c.rota)).toEqual(["GET /customers"]);
    expect(callsLocal17[0]?.url.searchParams.get("externalReference")).toBe(ORG);
  });

  it("⭐ A new customer POST includes a character-only document, organization externalReference and disabled Asaas notifications", async () => {
    const { adaptador: adapterLocal19, chamadas: callsLocal18 } = mount({
      "GET /customers": list(),
      "POST /customers": { corpo: { object: "customer", id: "cus_novo" } },
    });
    expect(await adapterLocal19.garantirCliente(ORG_DATA)).toBe("cus_novo");
    expect(callsLocal18[1]?.corpo).toEqual({
      name: "Clínica Exemplo Ltda",
      email: "financeiro@example.com",
      cpfCnpj: "11222333000181",
      externalReference: ORG,
      notificationDisabled: true,
    });
  });

  it("A deleted search customer does not count: creates another", async () => {
    const { adaptador: adapterLocal20 } = mount({
      "GET /customers": list({ object: "customer", id: "cus_velho", deleted: true }),
      "POST /customers": { corpo: { id: "cus_novo" } },
    });
    expect(await adapterLocal20.garantirCliente(ORG_DATA)).toBe("cus_novo");
  });

  it("⭐ Missing document → documento_obrigatorio; incorrect digit → documento_invalido; neither touches network", async () => {
    const without = mount({});
    await expect(without.adaptador.garantirCliente({ ...ORG_DATA, documento: null })).rejects.toMatchObject({ codigo: "documento_obrigatorio", transitorio: false });
    const wrong = mount({});
    await expect(wrong.adaptador.garantirCliente({ ...ORG_DATA, documento: "11222333000182" })).rejects.toMatchObject({ codigo: "documento_invalido" });
    expect([...without.chamadas, ...wrong.chamadas]).toHaveLength(0);
  });

  it("A non-UUID organization → org_invalida without network access, never ZodError", async () => {
    const { adaptador: adapterLocal21, chamadas: callsLocal19 } = mount({});
    await expect(adapterLocal21.garantirCliente({ ...ORG_DATA, id: "abc" })).rejects.toMatchObject({ codigo: "org_invalida" });
    expect(callsLocal19).toHaveLength(0);
  });

  it("⭐ POST /customers returning 503 does NOT retry; the second click finds the customer by externalReference", async () => {
    const first = mount({ "GET /customers": list(), "POST /customers": { status: 503 } });
    await expect(first.adaptador.garantirCliente(ORG_DATA)).rejects.toMatchObject({ transitorio: true });
    expect(first.chamadas.filter((c) => c.rota === "POST /customers")).toHaveLength(1);
    const second = mount({ "GET /customers": list({ id: CUSTOMER }) });
    expect(await second.adaptador.garantirCliente(ORG_DATA)).toBe(CUSTOMER);
  });

  it("Documents never enter URLs or logs", async () => {
    const noticeLocal = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { adaptador: adapterLocal22, chamadas: callsLocal20 } = mount({ "GET /customers": [{ status: 503 }, list()], "POST /customers": { corpo: { id: "c" } } });
    await adapterLocal22.garantirCliente(ORG_DATA);
    expect(callsLocal20.map((c) => c.url.toString()).join(" ")).not.toContain("11222333000181");
    expect(noticeLocal.mock.calls.flat().join(" ")).not.toContain("11222333000181");
  });
});

type Row = Record<string, unknown>;
const subscriptionLocal = (o: Row = {}): Row => ({
  object: "subscription", id: "sub_1", customer: CUSTOMER, status: "ACTIVE", deleted: false, cycle: "MONTHLY",
  billingType: "UNDEFINED", value: 49.9, dateCreated: "2026-09-01", nextDueDate: "2026-12-01", ...o,
});
const billing = (o: Row = {}): Row => ({
  object: "payment", id: "pay_1", customer: CUSTOMER, subscription: "sub_1", status: "PENDING", value: 49.9,
  dueDate: "2026-10-01", invoiceUrl: `https://sandbox.asaas.com/i/${String(o.id ?? "pay_1")}`, deleted: false, ...o,
});
const routeOfSubscriptions = (allLocal: Row[]) => (url: URL): ResponseLocal =>
  list(...allLocal.filter((s) =>
    (url.searchParams.get("includeDeleted") === "true" || s.deleted !== true) &&
    (url.searchParams.get("status") === null || s.status === url.searchParams.get("status"))));
const routeOfPayments = (allLocal2: Row[]) => (url: URL): ResponseLocal =>
  list(...allLocal2.filter((c) =>
    (url.searchParams.get("subscription") === null || c.subscription === url.searchParams.get("subscription")) &&
    (url.searchParams.get("customer") === null || c.customer === url.searchParams.get("customer")) &&
    (url.searchParams.get("status") === null || c.status === url.searchParams.get("status"))));
const PLAN = { id: "1d0e4b9a-7c2f-4e1a-9b3c-5d6e7f8a9b0c", nome: "Essencial", precoCents: 4990, moeda: "BRL" as const, intervalo: "mes" as const };

describe("Start subscription", () => {
  const REQUEST = {
    clienteRef: CUSTOMER, orgId: ORG, plano: PLAN, trialAte: null as Date | null,
    urlDeVolta: "https://crm.example.com/cobranca/volta?para=painel", chaveIdempotencia: "idem-1",
  };
  const creating = (extra: Record<string, Reply> = {}) =>
    mount({
      "GET /subscriptions": routeOfSubscriptions([]),
      "POST /subscriptions": { corpo: subscriptionLocal({ id: "sub_novo" }) },
      "GET /payments": routeOfPayments([billing({ id: "pay_1", subscription: "sub_novo", dueDate: "2026-10-05" })]),
      ...extra,
    });

  it("⭐ Dollar/euro plans (migration 9332) reject before any call because Asaas would treat the number as reais", async () => {
    for (const currency of ["USD", "EUR"] as const) {
      const { adaptador: adapterLocal23, chamadas: callsLocal21 } = creating();
      const plan = { ...PLAN, moeda: currency };
      expect(await adapterLocal23.iniciarAssinatura({ ...REQUEST, plano: plan }).catch((e: unknown) => e)).toMatchObject({ codigo: "moeda_nao_suportada", transitorio: false });
      expect(await adapterLocal23.iniciarAjusteProporcional({ ...REQUEST, plano: plan, valorCents: 100 }).catch((e: unknown) => e)).toMatchObject({ codigo: "moeda_nao_suportada" });
      expect(await adapterLocal23.trocarPlano({ assinaturaRef: "sub_x", plano: plan }).catch((e: unknown) => e)).toMatchObject({ codigo: "moeda_nao_suportada" });
      expect(callsLocal21).toHaveLength(0);
    }
  });

  it("⭐ Creates with UNDEFINED for Pix, boleto or invoice card and returns the first invoiceUrl", async () => {
    const { adaptador: adapterLocal24, chamadas: callsLocal22 } = creating();
    expect(await adapterLocal24.iniciarAssinatura(REQUEST)).toEqual({
      url: "https://sandbox.asaas.com/i/pay_1", expiraEm: null, assinaturaRef: "sub_novo", sessaoId: "pay_1",
    });
    expect(callsLocal22.find((c) => c.rota === "PUT /payments/pay_1")?.corpo).toEqual({
      callback: { successUrl: "https://crm.example.com/cobranca/volta?para=painel&voltou=1", autoRedirect: true },
    });
    expect(callsLocal22.find((c) => c.rota === "POST /subscriptions")?.corpo).toEqual({
      customer: CUSTOMER, billingType: "UNDEFINED", value: 49.9, cycle: "MONTHLY", nextDueDate: "2026-10-05",
      description: "Essencial", externalReference: ORG,
      callback: { successUrl: "https://crm.example.com/cobranca/volta?para=painel&voltou=1", autoRedirect: true },
    });
  });

  it.each([
    "nao-e-url", "http://crm.example.com/volta", "javascript:alert(1)",
    "https://usuario:senha@crm.example.com/volta", "https://crm.example.com/volta#fragmento",
  ])("An unusable return is not sent to the provider; billing proceeds without automatic return: %s", async (urlOfReturn) => {
    const { adaptador: adapterLocal25, chamadas: callsLocal23 } = creating();
    expect(await adapterLocal25.iniciarAssinatura({ ...REQUEST, urlDeVolta: urlOfReturn })).toMatchObject({ url: "https://sandbox.asaas.com/i/pay_1" });
    expect(callsLocal23.find((c) => c.rota === "POST /subscriptions")?.corpo).not.toHaveProperty("callback");
    expect(callsLocal23.some((c) => c.rota.startsWith("PUT /payments"))).toBe(false);
  });

  it("An account rejecting an unregistered callback retries ONCE without it and creates the charge", async () => {
    const { adaptador: adapterLocal26, chamadas: callsLocal24 } = creating({
      "POST /subscriptions": (_url, bodyLocal9) =>
        bodyLocal9 !== null && typeof bodyLocal9 === "object" && "callback" in bodyLocal9
          ? { status: 400, corpo: { errors: [{ code: "invalid_callback" }] } }
          : { corpo: subscriptionLocal({ id: "sub_novo" }) },
    });
    expect(await adapterLocal26.iniciarAssinatura(REQUEST)).toMatchObject({ assinaturaRef: "sub_novo", url: "https://sandbox.asaas.com/i/pay_1" });
    const posts = callsLocal24.filter((c) => c.rota === "POST /subscriptions");
    expect(posts).toHaveLength(2);
    expect(posts[1]?.corpo).not.toHaveProperty("callback");
    expect(callsLocal24.some((c) => c.rota.startsWith("PUT /payments"))).toBe(false);
  });

  it("A rejection unrelated to callback remains a rejection without hiding the real error", async () => {
    const { adaptador: adapterLocal27, chamadas: callsLocal25 } = creating({ "POST /subscriptions": { status: 400, corpo: { errors: [{ code: "invalid_customer" }] } } });
    await expect(adapterLocal27.iniciarAssinatura(REQUEST)).rejects.toMatchObject({ status: 400, codigo: "invalid_customer" });
    expect(callsLocal25.filter((c) => c.rota === "POST /subscriptions")).toHaveLength(2);
  });

  it("A failed POST with 5xx is not retried without callback because creation may have succeeded", async () => {
    const { adaptador: adapterLocal28, chamadas: callsLocal26 } = creating({ "POST /subscriptions": { status: 503 } });
    await expect(adapterLocal28.iniciarAssinatura(REQUEST)).rejects.toMatchObject({ status: 503 });
    expect(callsLocal26.filter((c) => c.rota === "POST /subscriptions")).toHaveLength(1);
  });

  it("Failure attaching callback to an invoice preserves the valid link without another subscription", async () => {
    const { adaptador: adapterLocal29, chamadas: callsLocal27 } = mount({
      "GET /subscriptions": routeOfSubscriptions([subscriptionLocal({ id: "sub_viva" })]),
      "GET /payments": routeOfPayments([billing({ id: "pay_v", subscription: "sub_viva" })]),
      "PUT /payments/pay_v": { status: 503 },
    });
    expect(await adapterLocal29.iniciarAssinatura(REQUEST)).toMatchObject({ assinaturaRef: "sub_viva", url: "https://sandbox.asaas.com/i/pay_v" });
    expect(callsLocal27.filter((c) => c.rota.startsWith("POST "))).toHaveLength(0);
    expect(callsLocal27.filter((c) => c.rota === "PUT /payments/pay_v").length).toBeGreaterThan(0);
  });

  it("⭐ Creates a standalone prorated charge for the same customer and recovers payment through an idempotent reference", async () => {
    const { adaptador: adapterLocal30, chamadas: callsLocal28 } = mount({
      "GET /payments": routeOfPayments([]),
      "POST /payments": { corpo: billing({ id: "pay_upgrade", invoiceUrl: "https://sandbox.asaas.com/i/pay_upgrade" }) },
    });
    const result = await adapterLocal30.iniciarAjusteProporcional({
      clienteRef: CUSTOMER, orgId: ORG, plano: PLAN, valorCents: 3065, chaveIdempotencia: "troca-1", urlDeVolta: "https://crm.example.com/volta",
    });
    expect(result).toEqual({ pagamentoRef: "pay_upgrade", url: "https://sandbox.asaas.com/i/pay_upgrade" });
    expect(callsLocal28.find((c) => c.rota === "POST /payments")?.corpo).toMatchObject({
      customer: CUSTOMER, billingType: "UNDEFINED", value: 30.65, externalReference: `upgrade:${ORG}:troca-1`,
    });
  });

  it.each([
    ["PENDING", "pendente"], ["OVERDUE", "pendente"],
    ["AWAITING_RISK_ANALYSIS", "pendente"],
    ["RECEIVED", "pago"], ["CONFIRMED", "pago"], ["REFUNDED", "encerrado"],
  ])("⭐ Prorated adjustment with status %s → %s", async (status, expectedLocal2) => {
    const { adaptador: adapterLocal31 } = mount({ "GET /payments/pay_upgrade": { corpo: billing({ id: "pay_upgrade", status }) } });
    await expect(adapterLocal31.lerPagamentoProporcional("pay_upgrade")).resolves.toBe(expectedLocal2);
  });

  it("⭐ #2609 Session expiration uses DELETE /payments/{id}, removing the charge and invalidating invoiceUrl", async () => {
    const { adaptador: adapterLocal32, chamadas: callsLocal29 } = mount({ "DELETE /payments/pay_aberta": { corpo: { id: "pay_aberta", deleted: true } } });
    await adapterLocal32.expirarSessao("pay_aberta");
    expect(callsLocal29.map((c) => c.rota)).toEqual(["DELETE /payments/pay_aberta"]);
  });

  it("⭐ #2609 Already deleted charge 404 is desired; non-Asaas-charge IDs reject before calling (422)", async () => {
    const { adaptador: adapterLocal33 } = mount({ "DELETE /payments/pay_aberta": { status: 404, corpo: { errors: [{ code: "not_found" }] } } });
    await expect(adapterLocal33.expirarSessao("pay_aberta")).resolves.toBeUndefined();
    await expect(adapterLocal33.expirarSessao("cs_aberta")).rejects.toMatchObject({ status: 422, codigo: "sessao_de_outro_provedor" });
  });

  it("#2609 Provider 5xx while expiring propagates so callers cannot assume the link died", async () => {
    const { adaptador: adapterLocal34 } = mount({ "DELETE /payments/pay_aberta": { status: 503, corpo: { errors: [{ code: "unavailable" }] } } });
    await expect(adapterLocal34.expirarSessao("pay_aberta")).rejects.toMatchObject({ status: 503, transitorio: true });
  });

  it("⭐ During a free trial, the first charge is due on its final day in São Paulo (Review Focus 5)", async () => {
    const { adaptador: adapterLocal35, chamadas: callsLocal30 } = creating();
    await adapterLocal35.iniciarAssinatura({ ...REQUEST, trialAte: new Date("2026-10-20T02:30:00Z") });
    expect((callsLocal30.find((c) => c.rota === "POST /subscriptions")?.corpo as Row).nextDueDate).toBe("2026-10-19");
  });

  it("An expired trial is due today; annual plans use YEARLY", async () => {
    const { adaptador: adapterLocal36, chamadas: callsLocal31 } = creating();
    await adapterLocal36.iniciarAssinatura({ ...REQUEST, trialAte: new Date("2026-10-01T12:00:00Z"), plano: { ...PLAN, intervalo: "ano" } });
    expect(callsLocal31.find((c) => c.rota === "POST /subscriptions")?.corpo).toMatchObject({ nextDueDate: "2026-10-05", cycle: "YEARLY" });
  });

  it("⭐ An existing ACTIVE subscription from a lost previous response is reused without POST", async () => {
    const { adaptador: adapterLocal37, chamadas: callsLocal32 } = mount({
      "GET /subscriptions": routeOfSubscriptions([subscriptionLocal({ id: "sub_viva" })]),
      "GET /payments": routeOfPayments([billing({ id: "pay_v", subscription: "sub_viva" })]),
    });
    expect(await adapterLocal37.iniciarAssinatura(REQUEST)).toMatchObject({ assinaturaRef: "sub_viva", url: "https://sandbox.asaas.com/i/pay_v" });
    expect(callsLocal32.some((c) => c.rota === "POST /subscriptions")).toBe(false);
    expect(callsLocal32[0]?.url.searchParams.get("status")).toBe("ACTIVE");
    expect(callsLocal32.find((c) => c.rota === "PUT /payments/pay_v")?.corpo).toEqual({
      callback: { successUrl: "https://crm.example.com/cobranca/volta?para=painel&voltou=1", autoRedirect: true },
    });
  });

  it("A not-yet-generated charge is transient; a second click reuses the subscription", async () => {
    const { adaptador: adapterLocal38 } = creating({ "GET /payments": routeOfPayments([]) });
    await expect(adapterLocal38.iniciarAssinatura(REQUEST)).rejects.toMatchObject({ codigo: "cobranca_ainda_nao_gerada", transitorio: true });
  });

  it("⭐ POST /subscriptions with 502 does not retry", async () => {
    const { adaptador: adapterLocal39, chamadas: callsLocal33 } = creating({ "POST /subscriptions": { status: 502 } });
    await expect(adapterLocal39.iniciarAssinatura(REQUEST)).rejects.toMatchObject({ transitorio: true });
    expect(callsLocal33.filter((c) => c.rota === "POST /subscriptions")).toHaveLength(1);
  });

  it("A non-https link → resposta_invalida and never reaches the screen", async () => {
    const { adaptador: adapterLocal40 } = creating({
      "GET /payments": routeOfPayments([billing({ subscription: "sub_novo", invoiceUrl: "javascript:alert(1)" })]),
    });
    await expect(adapterLocal40.iniciarAssinatura(REQUEST)).rejects.toMatchObject({ codigo: "resposta_invalida" });
  });

  it("The return uses callback but the idempotency key is not sent to Asaas", async () => {
    const { adaptador: adapterLocal41, chamadas: callsLocal34 } = creating();
    await adapterLocal41.iniciarAssinatura(REQUEST);
    const allLocal3 = JSON.stringify(callsLocal34.map((c) => [c.url.toString(), c.corpo]));
    expect(allLocal3).toContain("cobranca/volta");
    expect(allLocal3).not.toContain("idem-1");
  });
});

const endLocal = (data: string) => fimDoDiaEmSaoPaulo(data);

describe("Read status", () => {
  const read = (subscriptions: Row[], charges: Row[], now = NOW) => {
    const m = mount(
      { "GET /subscriptions": routeOfSubscriptions(subscriptions), "GET /payments": routeOfPayments(charges) },
      { agora: () => now },
    );
    return { ...m, situacao: m.adaptador.lerSituacao({ clienteRef: CUSTOMER }) };
  };

  it("No subscription at all", async () => {
    expect(await read([], []).situacao).toMatchObject({
      assinaturaRef: null, existe: false, assinaturasVivas: 0, cancelada: false, jaPagou: false,
      proximoVencimento: null, linkDePagamento: null, statusBruto: "sem_assinatura",
    });
  });

  it("⭐ Current: paid period and the next already-generated open charge", async () => {
    const { situacao: statusLocal } = read([subscriptionLocal()], [
      billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" }),
      billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
    ]);
    expect(await statusLocal).toEqual({
      assinaturaRef: "sub_1", existe: true, assinaturasVivas: 1, cancelada: false, cancelaNoFim: false,
      emAtraso: false, vencidaDesde: null, proximoVencimento: endLocal("2026-11-01"), jaPagou: true,
      emTesteNoProvedorAte: null, pagamentoSemAssinaturaViva: false,
      periodoPagoDesde: new Date("2026-10-01T03:00:00.000Z"),
      linkDePagamento: "https://sandbox.asaas.com/i/pay_nov", precoCents: 4990, statusBruto: "ACTIVE",
    });
  });

  it("⭐ nextDueDate is NOT period end: it is the next charge not yet generated", async () => {
    const { situacao: statusLocal2 } = read([subscriptionLocal({ nextDueDate: "2026-12-01" })], [
      billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" }),
      billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
    ]);
    const { proximoVencimento: nextDueDateLocal } = await statusLocal2;
    expect(nextDueDateLocal).toEqual(endLocal("2026-11-01"));
    expect(nextDueDateLocal).not.toEqual(endLocal("2026-12-01"));
  });

  it("⭐ Charges generated 40 days ahead do not extend the paid period or become overdue (Review Focus 2)", async () => {
    expect(await read([subscriptionLocal({ nextDueDate: "2027-01-01" })], [
      billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" }),
      billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
      billing({ id: "pay_dez", status: "PENDING", dueDate: "2026-12-01" }),
    ]).situacao).toMatchObject({
      existe: true, jaPagou: true, emAtraso: false, vencidaDesde: null, proximoVencimento: endLocal("2026-11-01"),
      linkDePagamento: "https://sandbox.asaas.com/i/pay_nov", statusBruto: "ACTIVE",
    });
  });

  it("⭐ ACTIVE with only PENDING is not existing access; unpaid subscription keeps the account suspended", async () => {
    expect(await read([subscriptionLocal()], [billing({ status: "PENDING", dueDate: "2026-10-05" })]).situacao).toMatchObject({
      existe: false, assinaturasVivas: 1, cancelada: false, jaPagou: false, emAtraso: false,
      linkDePagamento: "https://sandbox.asaas.com/i/pay_1", statusBruto: "ACTIVE:sem_pagamento",
    });
  });

  it("⭐ CONFIRMED approved-card payment already counts as paid before balance release", async () => {
    const { situacao: statusLocal3, chamadas: callsLocal35 } = read([subscriptionLocal()], [billing({ status: "CONFIRMED", dueDate: "2026-10-01" })]);
    expect(await statusLocal3).toMatchObject({ existe: true, jaPagou: true, proximoVencimento: endLocal("2026-11-01") });
    expect(callsLocal35.map((c) => c.url.searchParams.get("status"))).toEqual(expect.arrayContaining(["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"]));
  });

  it("⭐ includeDeleted preserves a removed subscription: canceling on paid-month day 2 retains access to period end (Review Focus 3)", async () => {
    const { situacao: statusLocal4, chamadas: callsLocal36 } = read(
      [subscriptionLocal({ deleted: true })],
      [billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" })],
      new Date("2026-10-02T15:00:00Z"),
    );
    expect(await statusLocal4).toMatchObject({
      assinaturaRef: "sub_1", existe: false, assinaturasVivas: 0, cancelada: true, jaPagou: true,
      proximoVencimento: endLocal("2026-11-01"), linkDePagamento: null, statusBruto: "REMOVIDA:encerrada",
    });
    expect(callsLocal36.find((c) => c.rota === "GET /subscriptions")?.url.searchParams.get("includeDeleted")).toBe("true");
  });

  it.each([["INACTIVE"], ["EXPIRED"]])("%s is terminal → canceled", async (status) => {
    expect(await read([subscriptionLocal({ status })], []).situacao).toMatchObject({ cancelada: true, statusBruto: `${status}:encerrada` });
  });

  it("⭐ OVERDUE starts at due-day end and uses the oldest overdue link", async () => {
    expect(await read([subscriptionLocal()], [
      billing({ id: "pay_set", status: "RECEIVED", dueDate: "2026-09-01" }),
      billing({ id: "pay_out", status: "OVERDUE", dueDate: "2026-10-01" }),
      billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
    ]).situacao).toMatchObject({
      existe: true, emAtraso: true, vencidaDesde: endLocal("2026-10-01"), proximoVencimento: endLocal("2026-10-01"),
      linkDePagamento: "https://sandbox.asaas.com/i/pay_out", statusBruto: "ACTIVE:em_atraso",
    });
  });

  it("⭐ A PENDING boleto due today is not overdue", async () => {
    expect(await read([subscriptionLocal()], [
      billing({ id: "pay_set", status: "RECEIVED", dueDate: "2026-09-05" }),
      billing({ id: "pay_out", status: "PENDING", dueDate: "2026-10-05" }),
    ]).situacao).toMatchObject({ emAtraso: false, vencidaDesde: null });
  });

  it.each([["REFUNDED"], ["CHARGEBACK_REQUESTED"], ["CHARGEBACK_DISPUTE"]])(
    "⭐ %s on the current-period charge means overdue",
    async (status) => {
      expect(await read([subscriptionLocal()], [
        billing({ id: "pay_set", status: "RECEIVED", dueDate: "2026-09-01" }),
        billing({ id: "pay_out", status, dueDate: "2026-10-01" }),
        billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
      ]).situacao).toMatchObject({ existe: true, emAtraso: true, vencidaDesde: endLocal("2026-10-01") });
    },
  );

  it("Refunding an old period does not reopen it", async () => {
    expect(await read([subscriptionLocal()], [
      billing({ id: "pay_ago", status: "REFUNDED", dueDate: "2026-08-01" }),
      billing({ id: "pay_set", status: "RECEIVED", dueDate: "2026-09-01" }),
      billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" }),
    ]).situacao).toMatchObject({ emAtraso: false, vencidaDesde: null });
  });

  it("⭐ Cancel and resubscribe with the new first payment pending: new primary, existe=false, jaPagou=true", async () => {
    expect(await read(
      [subscriptionLocal({ id: "sub_velha", deleted: true, dateCreated: "2026-08-01" }), subscriptionLocal({ id: "sub_nova", dateCreated: "2026-10-03" })],
      [
        billing({ id: "pay_velha", subscription: "sub_velha", status: "RECEIVED", dueDate: "2026-09-01" }),
        billing({ id: "pay_nova", subscription: "sub_nova", status: "PENDING", dueDate: "2026-10-03" }),
      ],
    ).situacao).toMatchObject({
      assinaturaRef: "sub_nova", existe: false, jaPagou: true, assinaturasVivas: 1, cancelada: false,
      proximoVencimento: endLocal("2026-10-01"), linkDePagamento: "https://sandbox.asaas.com/i/pay_nova",
    });
  });

  it("Two live subscriptions mean duplicate billing; the newest is primary", async () => {
    expect(await read([subscriptionLocal({ id: "sub_a" }), subscriptionLocal({ id: "sub_b", dateCreated: "2026-10-04" })], []).situacao).toMatchObject({
      assinaturasVivas: 2, assinaturaRef: "sub_b",
    });
  });

  it("Annual: paid period ends one year after due date", async () => {
    expect(await read([subscriptionLocal({ cycle: "YEARLY" })], [billing({ status: "RECEIVED", dueDate: "2026-03-10" })]).situacao).toMatchObject({
      proximoVencimento: endLocal("2027-03-10"),
    });
  });

  it("A non-https link is excluded and its log notice includes only the scheme", async () => {
    const noticeLocal2 = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await read([subscriptionLocal()], [billing({ invoiceUrl: "javascript:alert(1)" })]).situacao).linkDePagamento).toBeNull();
    expect(noticeLocal2.mock.calls.flat().join(" ")).toContain("cobranca.link_invalido");
  });

  it("Unexpected shape → resposta_invalida; synchronization records leitura_invalida and preserves state", async () => {
    const m = mount({ "GET /subscriptions": { corpo: { data: "x" } }, "GET /payments": list() });
    await expect(m.adaptador.lerSituacao({ clienteRef: CUSTOMER })).rejects.toMatchObject({ codigo: "resposta_invalida" });
  });
});

describe("Change plan", () => {
  const PRO = { id: "2e1f5c0b-8d3a-4f2b-a0c4-6e7f8a9b0c1d", nome: "Pro", precoCents: 9990, moeda: "BRL" as const, intervalo: "mes" as const };
  const switchLocal = (chargesLocal: Row[], put: Reply = { corpo: subscriptionLocal({ value: 99.9 }) }, nowLocal = NOW) => {
    const m = mount({ "GET /payments": routeOfPayments(chargesLocal), "PUT /subscriptions/sub_1": put }, { agora: () => nowLocal });
    return { ...m, troca: m.adaptador.trocarPlano({ assinaturaRef: "sub_1", plano: PRO }) };
  };

  it("⭐ A paid period sends PUT with the new value and updatePendingPayments for the future-period charge", async () => {
    const { troca: change, chamadas: callsLocal37 } = switchLocal([
      billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" }),
      billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
    ]);
    await change;
    expect(callsLocal37.map((c) => c.rota)).toEqual(["GET /payments", "PUT /subscriptions/sub_1"]);
    expect(callsLocal37[1]?.corpo).toEqual({ value: 99.9, description: "Pro", updatePendingPayments: true });
  });

  it("⭐ Two future pending charges plus a paid current charge allow switching and both receive the new price (Review Focus 4)", async () => {
    const { troca: changeLocal, chamadas: callsLocal38 } = switchLocal([
      billing({ id: "pay_out", status: "RECEIVED", dueDate: "2026-10-01" }),
      billing({ id: "pay_nov", status: "PENDING", dueDate: "2026-11-01" }),
      billing({ id: "pay_dez", status: "PENDING", dueDate: "2026-12-01" }),
    ]);
    await changeLocal;
    expect(callsLocal38.find((c) => c.rota === "PUT /subscriptions/sub_1")?.corpo).toMatchObject({ value: 99.9, updatePendingPayments: true });
  });

  it.each([
    ["OVERDUE", "2026-09-01"],
    ["PENDING", "2026-10-05"],
    ["PENDING", "2026-10-01"],
  ])("⭐ Guard: %s due %s for an unpaid current period rejects without PUT", async (status, dueDate) => {
    const { troca: changeLocal2, chamadas: callsLocal39 } = switchLocal([billing({ status, dueDate })]);
    await expect(changeLocal2).rejects.toMatchObject({ codigo: "pagamento_do_periodo_pendente", transitorio: false, status: null });
    expect(callsLocal39.some((c) => c.rota.startsWith("PUT"))).toBe(false);
  });

  it("⭐ Day rollover: 02:30 UTC on 06/10 is 05/10, so PENDING for 06/10 is future; 03:00 UTC makes it current (Review Focus 5)", async () => {
    const chargesLocal2 = [
      billing({ id: "pay_set", status: "RECEIVED", dueDate: "2026-09-06" }),
      billing({ id: "pay_out", status: "PENDING", dueDate: "2026-10-06" }),
    ];
    const before = switchLocal(chargesLocal2, undefined, new Date("2026-10-06T02:30:00Z"));
    await before.troca;
    expect(before.chamadas.some((c) => c.rota === "PUT /subscriptions/sub_1")).toBe(true);
    const after = switchLocal(chargesLocal2, undefined, new Date("2026-10-06T03:00:00Z"));
    await expect(after.troca).rejects.toMatchObject({ codigo: "pagamento_do_periodo_pendente" });
    expect(after.chamadas.some((c) => c.rota.startsWith("PUT"))).toBe(false);
  });

  it("⭐ During free trial, the first future charge due at trial end gets the new price", async () => {
    const { troca: changeLocal3, chamadas: callsLocal40 } = switchLocal([billing({ status: "PENDING", dueDate: "2026-10-06" })]);
    await changeLocal3;
    expect(callsLocal40.some((c) => c.rota === "PUT /subscriptions/sub_1")).toBe(true);
  });

  it("⭐ The guard does NOT use nextDueDate and never reads the subscription", async () => {
    const { troca: changeLocal4, chamadas: callsLocal41 } = switchLocal([billing({ status: "RECEIVED", dueDate: "2026-10-01" })]);
    await changeLocal4;
    expect(callsLocal41.some((c) => c.rota.startsWith("GET /subscriptions"))).toBe(false);
  });

  it("PUT is idempotent: 503 then 200 retries", async () => {
    const { troca: changeLocal5, chamadas: callsLocal42 } = switchLocal([billing({ status: "RECEIVED" })], [{ status: 503 }, { corpo: subscriptionLocal() }]);
    await changeLocal5;
    expect(callsLocal42.filter((c) => c.rota.startsWith("PUT"))).toHaveLength(2);
  });
});

describe("Cancel at end and management URL", () => {
  it("Cancellation DELETEs the subscription; 404 succeeds and 503 retries because DELETE is idempotent", async () => {
    const ok = mount({ "DELETE /subscriptions/sub_1": { corpo: { deleted: true, id: "sub_1" } } });
    await ok.adaptador.cancelarNoFim("sub_1");
    expect(ok.chamadas.map((c) => c.rota)).toEqual(["DELETE /subscriptions/sub_1"]);
    await mount({ "DELETE /subscriptions/sub_1": { status: 404 } }).adaptador.cancelarNoFim("sub_1");
    const outsideLocal = mount({ "DELETE /subscriptions/sub_1": [{ status: 503 }, { corpo: { deleted: true } }] });
    await outsideLocal.adaptador.cancelarNoFim("sub_1");
    expect(outsideLocal.chamadas).toHaveLength(2);
  });

  it("⭐ Management pays the open charge because Asaas has no portal; without one, returns null", async () => {
    const open = mount({
      "GET /subscriptions": routeOfSubscriptions([subscriptionLocal()]),
      "GET /payments": routeOfPayments([billing({ id: "pay_out", status: "OVERDUE" })]),
    });
    expect(await open.adaptador.urlDeGerenciar({ clienteRef: CUSTOMER, urlDeVolta: "https://crm.example.com" })).toBe(
      "https://sandbox.asaas.com/i/pay_out",
    );
    const closed = mount({ "GET /subscriptions": routeOfSubscriptions([]), "GET /payments": routeOfPayments([]) });
    expect(await closed.adaptador.urlDeGerenciar({ clienteRef: CUSTOMER, urlDeVolta: "https://crm.example.com" })).toBeNull();
  });

  it("⭐ Satisfies the complete contract", () => {
    const a: AdaptadorDeCobranca = mount({}).adaptador;
    expect(a.id).toBe("asaas");
    expect(Object.keys(a).sort()).toEqual(
      ["id", "testarChave", "prepararWebhook", "removerWebhooks", "clienteExiste", "verificarWebhook", "garantirCliente",
        "iniciarAssinatura", "iniciarAjusteProporcional", "lerPagamentoProporcional", "expirarSessao", "lerSituacao", "trocarPlano", "cancelarNoFim", "urlDeGerenciar"].sort(),
    );
  });
});
