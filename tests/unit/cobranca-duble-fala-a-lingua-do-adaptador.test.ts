// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { subirProvedorDeCobranca, type ProvedorDeCobrancaFalso } from "../e2e/fixtures/provedor-de-cobranca";

const state = vi.hoisted(() => ({ base: "", chave: ["rk", "test", "contratoDoDuble0123"].join("_") }));

vi.mock("@/lib/instalacao/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/config")>()),
  valorDaInstalacao: async (key: string) =>
    key === "STRIPE_SECRET_KEY" ? { valor: state.chave, fonte: "banco" as const } : { valor: null, fonte: "ausente" as const },
}));
vi.mock("@/lib/cobranca/provedores/base-de-teste", () => ({
  baseDeTesteDaCobranca: () => state.base,
  resolverBaseDeTeste: () => state.base,
}));

const received: Array<{ corpo: string; assinatura: string }> = [];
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
      received.push({ corpo: Buffer.concat(parts).toString("utf8"), assinatura: String(req.headers["stripe-signature"] ?? "") });
      response.writeHead(200).end();
    });
  });
  await new Promise<void>((ok) => receptor.listen(0, "127.0.0.1", () => ok()));
  urlDoReceptor = `http://127.0.0.1:${(receptor.address() as AddressInfo).port}/api/v1/webhooks/cobranca/stripe`;
});
afterAll(async () => {
  await double.fechar();
  await new Promise<void>((ok) => receptor.close(() => ok()));
});

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_IN_TEST = "22222222-2222-4222-8222-222222222222";
const ESSENTIAL = { id: "33333333-3333-4333-8333-333333333333", nome: "Essencial", precoCents: 4990, moeda: "BRL" as const, intervalo: "mes" as const };
const PROFESSIONAL = { id: "44444444-4444-4444-8444-444444444444", nome: "Professional", precoCents: 9990, moeda: "BRL" as const, intervalo: "mes" as const };
const RETURNS = "http://localhost:3001/app/settings/billing?voltou=1";

async function stripe() {
  const { adaptador } = await import("@/lib/cobranca/provedores");
  return adaptador("stripe");
}

describe("e2e double × Stripe adapter", () => {
  it("From key testing to cancellation, each stuntman's response is read as the spec dictates", async () => {
    const s = await stripe();
    expect(await s.testarChave()).toEqual({ ok: true, modo: "teste" });

    const preparation = await s.prepararWebhook(urlDoReceptor, "dono@contrato.test");
    if (!("segredo" in preparation)) throw new Error("a Stripe registra o webhook por API; o modo manual é só do Asaas");
    await preparation.confirmar();
    expect(preparation.segredo).toBe(double.segredoDoWebhook());
    expect(double.urlDoWebhook()).toBe(urlDoReceptor);

    const customer = await s.garantirCliente({ id: ORG, nome: "Loja Contrato", email: "admin@contrato.test", documento: null });
    expect(double.clienteDaOrg(ORG)).toBe(customer);
    expect(await s.clienteExiste(customer)).toBe(true);
    expect(await s.clienteExiste("cus_de_outra_conta")).toBe(false);
    expect(await s.lerSituacao({ clienteRef: customer })).toMatchObject({ existe: false, assinaturasVivas: 0, jaPagou: false, cancelada: false, emAtraso: false });

    const start = await s.iniciarAssinatura({ clienteRef: customer, orgId: ORG, plano: ESSENTIAL, trialAte: null, urlDeVolta: RETURNS, chaveIdempotencia: "contrato-1" });
    expect(start.url.startsWith(`${double.base}/checkout/`)).toBe(true);
    const paid = await fetch(`${start.url}/pagar`, { method: "POST", redirect: "manual" });
    expect(paid.status).toBe(303);
    expect(paid.headers.get("location")).toContain("/app/settings/billing");

    const alive = await s.lerSituacao({ clienteRef: customer });
    expect(alive).toMatchObject({ existe: true, assinaturasVivas: 1, jaPagou: true, emAtraso: false, cancelada: false, cancelaNoFim: false, linkDePagamento: null, emTesteNoProvedorAte: null });
    const days = ((alive.proximoVencimento?.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);


    expect(received).toHaveLength(3);
    for (const notice of received) {
      const sign = s.verificarWebhook(notice.corpo, new Headers({ "stripe-signature": notice.assinatura }), preparation.segredo, new Date());
      expect(sign?.clienteRef).toBe(customer);
    }

    const first = received[0]!;
    expect(s.verificarWebhook(`${first.corpo} `, new Headers({ "stripe-signature": first.assinatura }), preparation.segredo, new Date())).toBeNull();

    const link = await double.atrasar(customer);
    expect(await s.lerSituacao({ clienteRef: customer })).toMatchObject({ existe: true, emAtraso: true, linkDePagamento: link });
    expect((await fetch(`${link}/pagar`, { method: "POST", redirect: "manual" })).status).toBe(303);
    const quitado = await s.lerSituacao({ clienteRef: customer });
    expect(quitado).toMatchObject({ existe: true, emAtraso: false, linkDePagamento: null });

    await s.trocarPlano({ assinaturaRef: quitado.assinaturaRef!, plano: PROFESSIONAL });
    expect(double.assinaturaPrincipal(customer)).toMatchObject({ unit_amount: 9990, proration_behavior: "none" });

    expect((await s.urlDeGerenciar({ clienteRef: customer, urlDeVolta: RETURNS }))?.startsWith(`${double.base}/portal/`)).toBe(true);

    await s.cancelarNoFim(quitado.assinaturaRef!);
    expect(await s.lerSituacao({ clienteRef: customer })).toMatchObject({ existe: true, cancelaNoFim: true, cancelada: false });
  });

  it("3-day free trial becomes trial_end at the provider: in testing there, without existing yet, and the repeated product is accepted", async () => {
    const s = await stripe();
    const customer = await s.garantirCliente({ id: ORG_IN_TEST, nome: "Loja em Teste", email: "admin@teste.test", documento: null });
    const end = new Date(Date.now() + 3 * 86_400_000);
    const start = await s.iniciarAssinatura({ clienteRef: customer, orgId: ORG_IN_TEST, plano: ESSENTIAL, trialAte: end, urlDeVolta: RETURNS, chaveIdempotencia: "contrato-2" });
    expect((await fetch(`${start.url}/pagar`, { method: "POST", redirect: "manual" })).status).toBe(303);
    const status = await s.lerSituacao({ clienteRef: customer });
    expect(status).toMatchObject({ existe: false, assinaturasVivas: 1, jaPagou: false });
    expect(Math.abs((status.emTesteNoProvedorAte?.getTime() ?? 0) - end.getTime())).toBeLessThan(2_000);
  });

  it("every request carries the key only in the header, the fixed version and, if POST, the idempotency key", () => {
    expect(double.chamadas.length).toBeGreaterThan(10);
    for (const c of double.chamadas) {
      const label = `${c.metodo} ${c.caminho}`;
      expect(c.autorizacao, label).toBe(`Bearer ${state.chave}`);
      expect(c.versao, label).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(JSON.stringify(c.query), label).not.toContain(state.chave);
      if (c.metodo === "POST") expect(c.idempotencia, label).toBeTruthy();
    }
    expect(double.falhas).toEqual([]);
  });
});
