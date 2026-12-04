// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type * as ConfigDaInstalacao from "@/lib/instalacao/config";
import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";

import { subirProvedorDeCobranca, type ProvedorDeCobrancaFalso } from "../e2e/fixtures/provedor-de-cobranca";
import { gerarCpf, hojeEmSaoPaulo } from "../e2e/fixtures/provedor-de-cobranca-asaas";

const state = vi.hoisted(() => ({
  base: "",

  chave: ["$aact", "hmlg", "000ContratoDoDubleAsaas0123456789"].join("_"),
}));

vi.mock("@/lib/instalacao/config", async (importOriginal) => ({
  ...(await importOriginal<typeof ConfigDaInstalacao>()),
  valorDaInstalacao: async (key: string) =>
    key === "ASAAS_API_KEY" ? { valor: state.chave, fonte: "banco" as const } : { valor: null, fonte: "ausente" as const },
}));
vi.mock("@/lib/cobranca/provedores/base-de-teste", () => ({
  baseDeTesteDaCobranca: () => state.base,
  resolverBaseDeTeste: () => state.base,
}));

const EVENTS_OF_SPEC = [
  "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_OVERDUE", "PAYMENT_DELETED", "PAYMENT_RESTORED",
  "PAYMENT_REFUNDED", "PAYMENT_CHARGEBACK_REQUESTED", "SUBSCRIPTION_CREATED", "SUBSCRIPTION_UPDATED",
  "SUBSCRIPTION_INACTIVATED", "SUBSCRIPTION_DELETED",
];

const endDoDayInArePaulo = (day: string) => new Date(`${day}T23:59:59-03:00`).toISOString();

const received: Array<{ corpo: string; token: string }> = [];
let receptor: Server;
let urlDoReceptor = "";
let double: ProvedorDeCobrancaFalso;

beforeAll(async () => {
  double = await subirProvedorDeCobranca({ porta: 0 });
  state.base = double.base;
  receptor = createServer((req, response) => {
    const parts: Buffer[] = [];
    req.on("data", (p: Buffer) => parts.push(p));
    req.on("end", () => {
      received.push({ corpo: Buffer.concat(parts).toString("utf8"), token: String(req.headers["asaas-access-token"] ?? "") });
      response.writeHead(200).end();
    });
  });
  await new Promise<void>((ok) => receptor.listen(0, "127.0.0.1", () => ok()));
  urlDoReceptor = `http://127.0.0.1:${(receptor.address() as AddressInfo).port}/api/v1/webhooks/cobranca/asaas`;
});
afterAll(async () => {
  await double.fechar();
  await new Promise<void>((ok) => receptor.close(() => ok()));
});

const ORG = "55555555-5555-4555-8555-555555555555";
const ESSENTIAL = { id: "66666666-6666-4666-8666-666666666666", nome: "Essencial", precoCents: 4990, moeda: "BRL" as const, intervalo: "mes" as const };
const PROFESSIONAL = { id: "77777777-7777-4777-8777-777777777777", nome: "Professional", precoCents: 9990, moeda: "BRL" as const, intervalo: "mes" as const };
const RETURNS = "http://localhost:3001/app/settings/billing?voltou=1";

async function asaas() {
  const { adaptador } = await import("@/lib/cobranca/provedores");
  return adaptador("asaas");
}
const puts = () => double.asaas.chamadas.filter((c) => c.metodo === "PUT");

describe("stuntman's Asaas dialect × Asaas adapter", () => {
  it("From key testing to cancellation, each stuntman's response is read as §6.2 says", async () => {
    const a = await asaas();
    expect(await a.testarChave()).toEqual({ ok: true, modo: "teste" });

    const preparation = await a.prepararWebhook(urlDoReceptor, "dono@contrato.test");
    if (!("segredo" in preparation)) throw new Error("com a API aceitando, o webhook do Asaas nasce pela API");
    await preparation.confirmar();
    expect(double.asaas.urlDoWebhook()).toMatch(new RegExp(`^${urlDoReceptor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\?conexao=[0-9a-f]{8}$`));
    expect(double.asaas.tokenDoWebhook()).toBe(preparation.segredo);
    expect([...double.asaas.eventosDoWebhook()].sort()).toEqual([...EVENTS_OF_SPEC].sort());


    const cpf = gerarCpf();
    const wrong = cpf.slice(0, 10) + String((Number(cpf.slice(10)) + 1) % 10);
    await expect(a.garantirCliente({ id: ORG, nome: "Loja Contrato", email: "admin@contrato.test", documento: wrong })).rejects.toBeInstanceOf(ErroDoProvedor);
    expect(double.asaas.clienteDaOrg(ORG)).toBeNull();
    const customer = await a.garantirCliente({ id: ORG, nome: "Loja Contrato", email: "admin@contrato.test", documento: cpf });
    expect(double.asaas.clienteDaOrg(ORG)).toBe(customer);

    expect(await a.garantirCliente({ id: ORG, nome: "Loja Contrato", email: "admin@contrato.test", documento: cpf })).toBe(customer);
    expect(await a.clienteExiste(customer)).toBe(true);
    expect(await a.clienteExiste("cus_000000000000")).toBe(false);
    expect(await a.lerSituacao({ clienteRef: customer })).toMatchObject({ existe: false, assinaturasVivas: 0, jaPagou: false, cancelada: false, emAtraso: false, linkDePagamento: null, emTesteNoProvedorAte: null });


    const start = await a.iniciarAssinatura({ clienteRef: customer, orgId: ORG, plano: ESSENTIAL, trialAte: null, urlDeVolta: RETURNS, chaveIdempotencia: "contrato-1" });
    const [first] = double.asaas.cobrancasDe(customer);
    expect(first).toMatchObject({ status: "PENDING", dueDate: hojeEmSaoPaulo(), value: 49.9 });
    expect(start.url).toBe(`${double.base}/i/${first?.id}`);
    expect(first?.callback).toEqual({ successUrl: RETURNS, autoRedirect: true });
    const callbackBefore = { ...first?.callback };
    const callsBefore = double.asaas.chamadas.length;
    const rejected = await fetch(`${double.base}/v3/payments/${first?.id}`, {
      method: "PUT",
      headers: { access_token: state.chave, "User-Agent": "ContratoDuble/1", "Content-Type": "application/json" },
      body: JSON.stringify({ callback: { successUrl: RETURNS, autoRedirect: "true" } }),
    });
    expect(rejected.status).toBe(400);
    expect(first?.callback).toEqual(callbackBefore);
    expect(double.asaas.cobrancasDe(customer)).toHaveLength(1);
    expect(double.asaas.assinaturasDe(customer)).toHaveLength(1);
    expect(double.asaas.chamadas.slice(callsBefore)).toHaveLength(1);


    expect(double.asaas.cobrancasDe(customer).filter((c) => c.status === "PENDING")).toHaveLength(1);


    const pending = await a.lerSituacao({ clienteRef: customer });
    expect(pending).toMatchObject({ existe: false, assinaturasVivas: 1, jaPagou: false, linkDePagamento: start.url });

    const putsBefore = puts().length;
    await expect(a.trocarPlano({ assinaturaRef: pending.assinaturaRef ?? "", plano: PROFESSIONAL })).rejects.toMatchObject({ codigo: "pagamento_do_periodo_pendente", transitorio: false });
    expect(puts().length).toBe(putsBefore);

    expect((await a.iniciarAssinatura({ clienteRef: customer, orgId: ORG, plano: ESSENTIAL, trialAte: null, urlDeVolta: RETURNS, chaveIdempotencia: "contrato-2" })).url).toBe(start.url);
    expect(double.asaas.assinaturasDe(customer)).toHaveLength(1);


    expect((await fetch(`${start.url}/cartao`, { method: "POST", redirect: "manual" })).status).toBe(303);
    const paid = await a.lerSituacao({ clienteRef: customer });
    const next = double.asaas.cobrancasDe(customer).find((c) => c.status === "PENDING");
    expect(paid).toMatchObject({ existe: true, assinaturasVivas: 1, jaPagou: true, emAtraso: false, cancelada: false });

    expect(paid.proximoVencimento?.toISOString()).toBe(endDoDayInArePaulo(next?.dueDate ?? ""));
    expect(double.asaas.assinaturasDe(customer)[0]?.nextDueDate).not.toBe(next?.dueDate);


    await a.trocarPlano({ assinaturaRef: paid.assinaturaRef ?? "", plano: PROFESSIONAL });
    expect(puts().at(-1)?.corpo).toMatchObject({ value: 99.9, updatePendingPayments: true });
    expect(double.asaas.cobrancasDe(customer).filter((c) => c.status === "PENDING").map((c) => c.value)).toEqual([99.9]);
    expect(await a.urlDeGerenciar({ clienteRef: customer, urlDeVolta: RETURNS })).toBe(`${double.base}/i/${next?.id}`);


    const link = await double.asaas.vencer(customer);
    const expired = double.asaas.cobrancasDe(customer).find((c) => c.status === "OVERDUE");
    const devendo = await a.lerSituacao({ clienteRef: customer });
    expect(devendo).toMatchObject({ existe: true, emAtraso: true, linkDePagamento: link });
    expect(devendo.vencidaDesde?.toISOString()).toBe(endDoDayInArePaulo(expired?.dueDate ?? ""));
    expect((await fetch(`${link}/pix`, { method: "POST", redirect: "manual" })).status).toBe(303);
    const quitada = await a.lerSituacao({ clienteRef: customer });
    expect(quitada).toMatchObject({ existe: true, emAtraso: false });


    await a.cancelarNoFim(quitada.assinaturaRef ?? "");
    const canceled = await a.lerSituacao({ clienteRef: customer });
    expect(canceled).toMatchObject({ cancelada: true, existe: false, assinaturasVivas: 0, jaPagou: true, linkDePagamento: null });
    expect(canceled.proximoVencimento?.toISOString()).toBe(quitada.proximoVencimento?.toISOString());
    expect(double.asaas.chamadas.some((c) => c.metodo === "GET" && c.caminho === "/v3/subscriptions" && c.query.includeDeleted === "true")).toBe(true);


    expect(received.length).toBeGreaterThan(3);
    for (const notice of received) {
      const sign = a.verificarWebhook(notice.corpo, new Headers({ "asaas-access-token": notice.token }), preparation.segredo, new Date());
      expect(sign?.clienteRef).toBe(customer);
      expect(sign?.eventoId).toBe((JSON.parse(notice.corpo) as { id: string }).id);
    }
    const firstLocal = received[0];
    expect(a.verificarWebhook(firstLocal?.corpo ?? "", new Headers({ "asaas-access-token": `${firstLocal?.token}x` }), preparation.segredo, new Date())).toBeNull();
  });

  it("account without a registered domain refuses the callback: the charge goes out anyway, without automatic return and without double subscription", async () => {
    const a = await asaas();
    const org = "88888888-8888-4888-8888-888888888888";
    const customer = await a.garantirCliente({ id: org, nome: "Loja Sem Dominio", email: "admin@semdominio.test", documento: gerarCpf() });
    double.asaas.contaSemDominio(true);
    try {
      const start = await a.iniciarAssinatura({ clienteRef: customer, orgId: org, plano: ESSENTIAL, trialAte: null, urlDeVolta: RETURNS, chaveIdempotencia: "sem-dominio-1" });
      const [first] = double.asaas.cobrancasDe(customer);
      expect(start.url).toBe(`${double.base}/i/${first?.id}`);
      expect(first?.callback).toBeUndefined();
      expect(double.asaas.assinaturasDe(customer)).toHaveLength(1);
      expect(double.asaas.cobrancasDe(customer)).toHaveLength(1);
    } finally {
      double.asaas.contaSemDominio(false);
    }
  });

  it("⭐ reconnection: double refuses repeated URL like sandbox; the URL with ?conexao= passes, confirm leaves one, undo leaves the previous one", async () => {
    const a = await asaas();
    const one = await a.prepararWebhook(urlDoReceptor, "dono@contrato.test");
    const two = await a.prepararWebhook(urlDoReceptor, "dono@contrato.test");
    if (!("segredo" in one) || !("segredo" in two)) throw new Error("a reconexão não pode cair no ramo manual");
    await two.confirmar();
    expect(double.asaas.tokenDoWebhook()).toBe(two.segredo);
    const three = await a.prepararWebhook(urlDoReceptor, "dono@contrato.test");
    if (!("segredo" in three)) throw new Error("a reconexão não pode cair no ramo manual");
    await three.desfazer();
    expect(double.asaas.tokenDoWebhook()).toBe(two.segredo);
    expect(await a.removerWebhooks(urlDoReceptor)).toBe(1);
  });

  it("the double refuses a POST /webhooks with an already registered URL, like the sandbox (400 invalid_object)", async () => {
    const body = JSON.stringify({ name: "repetido", url: `${urlDoReceptor}?repetido=1`, email: "dono@contrato.test", enabled: true, interrupted: false, sendType: "SEQUENTIALLY", authToken: "t".repeat(32), events: ["PAYMENT_RECEIVED"] });
    const headers = { access_token: state.chave, "content-type": "application/json", "user-agent": "contrato" };
    const firstLocal = await fetch(`${double.base}/v3/webhooks`, { method: "POST", headers: headers, body: body });
    expect(firstLocal.status).toBe(200);
    const second = await fetch(`${double.base}/v3/webhooks`, { method: "POST", headers: headers, body: body });
    expect(second.status).toBe(400);
    expect(JSON.stringify(await second.json())).toContain("invalid_object");
    await (await asaas()).removerWebhooks(`${urlDoReceptor}?repetido=1`);
  });

  it("account that does not allow the webhook to be created via the API: the adapter returns the manual step by step with the 11 events of the spec", async () => {
    double.asaas.recusarCriacaoDeWebhook(true);
    try {
      const preparation = await (await asaas()).prepararWebhook(urlDoReceptor, "dono@contrato.test");
      if (!("manual" in preparation)) throw new Error("a API recusou e o adaptador não caiu no ramo manual");
      expect(preparation.manual.url.startsWith(`${urlDoReceptor}?conexao=`)).toBe(true);
      expect(preparation.manual.segredo.length).toBeGreaterThanOrEqual(32);
      expect([...preparation.manual.eventos].sort()).toEqual([...EVENTS_OF_SPEC].sort());
    } finally {
      double.asaas.recusarCriacaoDeWebhook(false);
    }
  });

  it("every request only takes the key in the access_token header, its own User-Agent and JSON in the body", () => {
    expect(double.asaas.chamadas.length).toBeGreaterThan(10);
    for (const c of double.asaas.chamadas) {
      const label = `${c.metodo} ${c.caminho}`;
      expect(c.chave, label).toBe(state.chave);
      expect(c.userAgent ?? "", label).not.toMatch(/^$|^(node|undici)\b/i);
      expect(JSON.stringify(c.query), label).not.toContain("aact_");
      if (c.metodo === "POST" || c.metodo === "PUT") expect(c.contentType ?? "", label).toMatch(/^application\/json/);
    }
    expect(double.falhas).toEqual([]);
  });

  it("production key never goes to the stuntman: only the official base receives it", async () => {
    const before = double.asaas.chamadas.length;
    const original = state.chave;
    state.chave = ["$aact", "prod", "000ChaveDeProducaoNuncaSai0123"].join("_");
    try {
      expect(await (await asaas()).testarChave()).toMatchObject({ ok: false });
    } finally {
      state.chave = original;
    }
    expect(double.asaas.chamadas.slice(before).filter((c) => (c.chave ?? "").includes("_prod_"))).toEqual([]);
  });
});