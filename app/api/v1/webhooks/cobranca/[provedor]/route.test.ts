import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  ligada: true,
  segredo: "whsec_teste" as string | null,
  sinal: { eventoId: "evt_1", tipo: "invoice.paid", clienteRef: "cus_1" } as { eventoId: string; tipo: string; clienteRef: string | null } | null,
  permitido: true,
  baldes: [] as string[],
  aviso: vi.fn(),
  erro: vi.fn(),
  banco: undefined as unknown as BancoFalso,
}));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => h.ligada }));
vi.mock("@/lib/cobranca/configuracao", () => ({ segredoDoWebhook: async () => h.segredo }));
vi.mock("@/lib/cobranca/provedores", () => ({ adaptador: () => ({ verificarWebhook: () => h.sinal }) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async (bucket: string) => {
    h.baldes.push(bucket);
    return { allowed: h.permitido };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.aviso, error: h.erro, info: vi.fn() } }));

import { POST } from "./route";

const ORG = "cccccccc-0000-4000-8000-000000000001";

interface World {
  duplicado: boolean;
  statusExistente: string;
  dona: { organization_id: string } | null;
  erroDona: boolean;
/** The company read THROWS (network/fetch aborted), instead of returning an error. */
  lancaDona: boolean;
  emit: Resposta;
}
let m: World;

function responder(c: Cadeia): Resposta {
  if (c.tabela === "webhook_events_log") {
    const op = operacao(c);
    if (op === "insert") return m.duplicado ? { error: { code: "23505", message: "dup" } } : { data: { id: "linha-1", status: "received" } };
    if (op === "select") return { data: { id: "linha-1", status: m.statusExistente } };
    return { data: null };
  }
  if (c.tabela === "cobranca_assinaturas") {
    if (m.lancaDona) throw new TypeError("fetch failed");
    return m.erroDona ? { error: { code: "08000", message: "sem banco" } } : { data: m.dona };
  }
  return {};
}

const request = (provider = "stripe", body = '{"id":"evt_1"}', ip: string | null = "10.0.0.1") =>
  POST(
    new NextRequest(`http://localhost/api/v1/webhooks/cobranca/${provider}`, {
      method: "POST",
      body: body,
      headers: { "stripe-signature": "t=1,v1=ab", ...(ip ? { "x-forwarded-for": ip } : {}) },
    }),
    { params: Promise.resolve({ provedor: provider }) },
  );
const doLog = (op: string) => h.banco.cadeias.filter((c) => c.tabela === "webhook_events_log" && operacao(c) === op);
const recorded = () => argumentos(doLog("insert")[0]!, "insert")?.[0] as Record<string, unknown> | undefined;
const emits = () => h.banco.rpcs.filter((r) => r.nome === "emit_event");
const TOKEN_ASAAS = ["token", "do", "aviso", "0123456789abcdef"].join("_");
const doAsaas = (headers: Record<string, string>) =>
  POST(
    new NextRequest("http://localhost/api/v1/webhooks/cobranca/asaas", { method: "POST", body: '{"id":"evt_1"}', headers }),
    { params: Promise.resolve({ provedor: "asaas" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.segredo = "whsec_teste";
  h.sinal = { eventoId: "evt_1", tipo: "invoice.paid", clienteRef: "cus_1" };
  h.permitido = true;
  h.baldes = [];
  m = { duplicado: false, statusExistente: "received", dona: { organization_id: ORG }, erroDona: false, lancaDona: false, emit: { data: "ev-1" } };
  h.banco = bancoFalso(responder, () => m.emit);
});

describe("billing webhook", () => {
  it("an unlisted provider, disabled setting or missing secret returns 404 without writing", async () => {
    expect((await request("mercadopago")).status).toBe(404);
    h.ligada = false;
    expect((await request()).status).toBe(404);
    h.ligada = true;
    h.segredo = null;
    expect((await request()).status).toBe(404);
    expect(h.banco.cadeias.filter((c) => c.tabela === "webhook_events_log")).toEqual([]);
  });

  it("⭐ invalid signature: 401 with owner-visible EVIDENCE (valid_signature=false row without org, id or headers)", async () => {
    h.sinal = null;
    expect((await request()).status).toBe(401);
    expect(recorded()).toEqual({
      organization_id: null, provider: "stripe", raw_body: "{}", headers: null, signature_header: null,
      valid_signature: false, external_id: null, status: "error", error_message: "assinatura_invalida",
    });
    expect(h.aviso).toHaveBeenCalledWith("cobranca.webhook_recusado", { provedor: "stripe", motivo: "assinatura_invalida" });
    expect(emits()).toEqual([]);
  });

  it("⭐ valid: pointer without org or headers and with body {id,type}; emits the signal and closes the row", async () => {
    const res = await request();
    expect(res.status).toBe(200);
    expect(recorded()).toEqual({
      organization_id: null, provider: "stripe", raw_body: '{"id":"evt_1","type":"invoice.paid"}', headers: null,
      signature_header: "t=1,v1=ab", valid_signature: true, external_id: "evt_1", event_type: "invoice.paid", status: "received",
    });
    expect(emits()[0]?.args).toEqual({
      p_event_type: "cobranca.sinal", p_entity_kind: "organization", p_entity_id: ORG,
      p_payload: { provedor: "stripe", evento_id: "evt_1", tipo: "invoice.paid" }, p_metadata: { origem: "webhook_cobranca" }, p_organization_id: ORG,
    });
    expect(argumentos(doLog("update")[0]!, "update")?.[0]).toMatchObject({ status: "processed" });
  });

  it("⭐ already processed duplicate: 200 without emitting", async () => {
    m.duplicado = true;
    m.statusExistente = "processed";
    expect((await request()).status).toBe(200);
    expect(emits()).toEqual([]);
  });

  it("⭐ duplicate still received (the previous emit failed): emits again and closes the row", async () => {
    m.duplicado = true;
    expect((await request()).status).toBe(200);
    expect(emits()).toHaveLength(1);
    expect(argumentos(doLog("update")[0]!, "update")?.[0]).toMatchObject({ status: "processed" });
  });

  it("unknown customer: error row with the reason, 200 and no signal (reconciliation repairs it)", async () => {
    m.dona = null;
    expect((await request()).status).toBe(200);
    expect(argumentos(doLog("update")[0]!, "update")?.[0]).toMatchObject({ status: "error", error_message: "cliente_desconhecido" });
    expect(emits()).toEqual([]);
  });

  it("failed emit: 503 and the row remains received (the provider redelivers)", async () => {
    m.emit = { data: null, error: { code: "XX000", message: "boom" } };
    expect((await request()).status).toBe(503);
    expect(doLog("update")).toEqual([]);
  });

  it("⭐ company read fails: 500 with the received pointer and reason, the error logged, and no emit", async () => {
    m.erroDona = true;
    expect((await request()).status).toBe(500);
    expect(recorded()).toEqual({
      organization_id: null, provider: "stripe", raw_body: '{"id":"evt_1","type":"invoice.paid"}', headers: null,
      signature_header: "t=1,v1=ab", valid_signature: true, external_id: "evt_1", event_type: "invoice.paid",
      status: "received", error_message: "falha_ao_identificar_empresa",
    });
    expect(h.erro).toHaveBeenCalledWith("cobranca.empresa_nao_identificada", { provedor: "stripe", codigo: "08000" });
    expect(emits()).toEqual([]);
  });

  it("⭐ company read THROWS: 500 but the pointer stays saved (the notice is not lost) — #3870", async () => {
    // Without the `catch`, the exception went up and the 500 left without any row: the
    // provider's redelivery was the only hope of a trace.
    m.lancaDona = true;
    expect((await request()).status).toBe(500);
    expect(recorded()).toMatchObject({
      organization_id: null,
      provider: "stripe",
      valid_signature: true,
      external_id: "evt_1",
      status: "received",
      error_message: "falha_ao_identificar_empresa",
    });
    expect(h.erro).toHaveBeenCalledWith("cobranca.leitura_da_empresa_falhou", {
      provedor: "stripe",
      motivo: "TypeError",
    });
    expect(emits()).toEqual([]);
  });

  it("⭐ redelivery after a read failure closes the same row and clears the reason", async () => {
    m.duplicado = true;
    m.statusExistente = "received";
    expect((await request()).status).toBe(200);
    expect(emits()).toHaveLength(1);
    expect(argumentos(doLog("update")[0]!, "update")?.[0]).toMatchObject({ status: "processed", error_message: null });
  });

  it.each([
    ["corpo vazio", "   ", "corpo_vazio"],
    ["corpo que não é JSON", '{"id":', "corpo_malformado"],
  ])("⭐ %s: 401 with a named reason, keeping the body out of the row", async (_name, body, motivo) => {
    h.sinal = null;
    expect((await request("stripe", body)).status).toBe(401);
    expect(recorded()).toMatchObject({ raw_body: "{}", headers: null, status: "error", error_message: motivo });
    expect(h.aviso).toHaveBeenCalledWith("cobranca.webhook_recusado", { provedor: "stripe", motivo });
  });

  it("⭐ the rejected body reaches neither the row nor the application log", async () => {
    h.sinal = null;
    await request("stripe", '{"cliente":{"email":"cliente@exemplo.com","cpf":"12345678901"}}');
    const trace = JSON.stringify([h.banco.cadeias, h.aviso.mock.calls]);
    expect(trace).not.toContain("cliente@exemplo.com");
    expect(trace).not.toContain("12345678901");
  });

  it("⭐ a VALID notice never receives 429 even with a full rejection bucket (reactivating a paid customer cannot wait)", async () => {
    h.permitido = false;
    expect((await request()).status).toBe(200);
    expect(h.baldes).toEqual([]);
  });

  it("invalid signatures above 120/min from the same IP return 429 without a row", async () => {
    h.sinal = null;
    h.permitido = false;
    expect((await request()).status).toBe(429);
    expect(h.baldes).toEqual(["cobranca-webhook-recusado:10.0.0.1"]);
    expect(doLog("insert")).toEqual([]);
  });

  it("a rejection without an upstream proxy counts in its own rejection bucket (shared only by rejections)", async () => {
    h.sinal = null;
    await request("stripe", '{"id":"evt_1"}', null);
    expect(h.baldes).toEqual(["cobranca-webhook-recusado:sem-proxy"]);
  });

  it("a body above 1 MB returns 413", async () => {
    expect((await request("stripe", "x".repeat(1_048_577))).status).toBe(413);
    expect(doLog("insert")).toEqual([]);
  });
});

describe("Asaas billing webhook (PR 3b)", () => {
  it("⭐ Asaas: the header token is never saved — not even as a signature, which only Stripe has", async () => {
    const res = await doAsaas({ "asaas-access-token": TOKEN_ASAAS, "stripe-signature": "t=1,v1=forjada" });
    expect(res.status).toBe(200);
    expect(recorded()).toMatchObject({ provider: "asaas", signature_header: null, headers: null });
    expect(JSON.stringify([h.banco.cadeias, h.banco.rpcs])).not.toContain(TOKEN_ASAAS);
  });

  it("Asaas with a wrong token: 401 with a rejection row containing neither token nor signature", async () => {
    h.sinal = null;
    expect((await doAsaas({ "asaas-access-token": TOKEN_ASAAS, "stripe-signature": "t=1,v1=forjada" })).status).toBe(401);
    expect(recorded()).toMatchObject({ provider: "asaas", signature_header: null, valid_signature: false, raw_body: "{}" });
    expect(JSON.stringify(h.banco.cadeias)).not.toContain(TOKEN_ASAAS);
  });

  it("⭐ leaked token flooding nonexistent customers: above the bucket, 200 WITHOUT a row (429 would stop the Asaas queue)", async () => {
    m.dona = null;
    h.permitido = false;
    const res = await doAsaas({ "asaas-access-token": TOKEN_ASAAS, "x-forwarded-for": "10.0.0.9" });
    expect(res.status).toBe(200);
    // Changing x-forwarded-for does not change the bucket: the key is global per provider.
    await doAsaas({ "asaas-access-token": TOKEN_ASAAS, "x-forwarded-for": "10.0.0.10" });
    expect(h.baldes).toEqual(["cobranca-webhook-desconhecido:asaas", "cobranca-webhook-desconhecido:asaas"]);
    expect(doLog("insert")).toEqual([]);
  });

  it("below the bucket limit, an unknown Asaas customer notice is saved as before (reconciliation repairs it)", async () => {
    m.dona = null;
    expect((await doAsaas({ "asaas-access-token": TOKEN_ASAAS })).status).toBe(200);
    expect(doLog("insert")).toHaveLength(1);
    expect(argumentos(doLog("update")[0]!, "update")?.[0]).toMatchObject({ status: "error", error_message: "cliente_desconhecido" });
  });

  it("⭐ company read failing above the bucket: 200 WITHOUT writing or error logging, like an unknown-customer notice", async () => {
    m.erroDona = true;
    h.permitido = false;
    expect((await doAsaas({ "asaas-access-token": TOKEN_ASAAS })).status).toBe(200);
    expect(h.baldes).toEqual(["cobranca-webhook-desconhecido:asaas"]);
    expect(doLog("insert")).toEqual([]);
    expect(h.erro).not.toHaveBeenCalled();
    expect(emits()).toEqual([]);
  });

  it("a failed company read below the bucket limit returns 500 with the received pointer and reason", async () => {
    m.erroDona = true;
    expect((await doAsaas({ "asaas-access-token": TOKEN_ASAAS })).status).toBe(500);
    expect(h.baldes).toEqual(["cobranca-webhook-desconhecido:asaas"]);
    expect(recorded()).toMatchObject({ status: "received", error_message: "falha_ao_identificar_empresa" });
  });

  it("control: a VALID notice for a known Asaas customer never goes through any bucket", async () => {
    h.permitido = false;
    expect((await doAsaas({ "asaas-access-token": TOKEN_ASAAS })).status).toBe(200);
    expect(h.baldes).toEqual([]);
  });
});
