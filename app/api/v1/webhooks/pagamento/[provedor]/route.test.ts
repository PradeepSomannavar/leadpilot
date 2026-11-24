import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

import { novoTokenDoAviso } from "@/lib/pagamentos/assinatura";
import type { Recebimento } from "@/lib/pagamentos/registrar";

const h = vi.hoisted(() => ({
  ligado: true,
  permitido: true,
  baldes: [] as string[],
  aviso: vi.fn(),
  erro: vi.fn(),
  banco: undefined as unknown as BancoFalso,
  auditorias: [] as Array<Record<string, unknown>>,
}));
vi.mock("@/lib/audit", () => ({
  audit: async (entrada: Record<string, unknown>) => {
    h.auditorias.push(entrada);
  },
}));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => h.ligado }));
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
const CONV = "cccccccc-0000-4000-8000-000000000002";
const LEAD = "cccccccc-0000-4000-8000-000000000004";
const REC = "cccccccc-0000-4000-8000-000000000005";
const WON_STAGE = "cccccccc-0000-4000-8000-000000000007";
const CURRENT_STAGE = "cccccccc-0000-4000-8000-000000000008";
const PIPELINE = "cccccccc-0000-4000-8000-000000000009";

/** The secret of THIS receipt, as the record delivered it. */
const { token: TOKEN, hash: HASH } = novoTokenDoAviso();

type Row = Recebimento & { aviso_token_hash: string };

/** A freshly registered receipt: NO provider id — the notification is what brings it. */
const pending = (over: Partial<Row> = {}): Row => ({
  id: REC,
  organization_id: ORG,
  conversation_id: CONV,
  lead_id: LEAD,
  provedor: "infinitepay",
  external_id: null,
  valor_cents: 100,
  moeda: "BRL",
  status: "pendente",
  pago_em: null,
  aviso_token_hash: HASH,
  ...over,
});

interface World {
  linha: Row | null;
  cas: Resposta;
  moveu: Resposta;
  lead: { id: string; stage_id: string | null; pipeline_id: string | null; status: string; contact_id: string | null } | null;
}

let m: World;

function responder(c: Cadeia): Resposta {
  const op = operacao(c);
  if (c.tabela === "pagamento_recebimentos") return op === "update" ? m.cas : { data: m.linha };
  if (c.tabela === "crm_stages") return { data: { id: WON_STAGE, name: "Pago" } };
  if (c.tabela === "crm_leads") return op === "update" ? m.moveu : { data: m.lead };
  if (c.tabela === "crm_lead_activities") return { data: null };
  return {};
}

const REAL_ITEMS = [{ price: 100, quantity: 1, image_url: null, description: "Test", product_reference: null }];
const apiNotification = (event: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    items: REAL_ITEMS,
    amount: 100,
    order_nsu: "uuid-gerado-pelo-provedor",
    event_type: event,
    invoice_slug: "slug-da-cobranca",
    invoice_type: "external_checkout",
    ...extra,
  });
const panelNotification = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    items: REAL_ITEMS,
    amount: 100,
    order_nsu: "uuid-gerado-pelo-provedor",
    paid_amount: 100,
    receipt_url: "https://recibo.exemplo/uuid",
    installments: 1,
    invoice_slug: "slug-da-cobranca",
    capture_method: "pix",
    transaction_nsu: "nsu-do-recibo",
    ...extra,
  });

/** The URL the record delivered, with the parameters in the REVERSE order of the one we set. */
const NOTIFICATION_URL = `?t=${TOKEN}&r=${REC}`;

const deliver = (options: { provedor?: string; corpo?: string; headers?: Record<string, string>; query?: string } = {}) => {
  const provider = options.provedor ?? "infinitepay";
  return POST(
    new NextRequest(`http://localhost/api/v1/webhooks/pagamento/${provider}${options.query ?? NOTIFICATION_URL}`, {
      method: "POST",
      body: options.corpo ?? panelNotification(),
      headers: { "x-forwarded-for": "10.0.0.1", ...(options.headers ?? {}) },
    }),
    { params: Promise.resolve({ provedor: provider }) },
  );
};

/** Every write observed on the fake database — the measure of "NOTHING changed". */
const writes = () => h.banco.cadeias.filter((c) => operacao(c) !== "select");

beforeEach(() => {
  vi.clearAllMocks();
  h.ligado = true;
  h.permitido = true;
  h.baldes = [];
  h.auditorias = [];
  m = {
    linha: pending(),
    cas: { data: [{ id: REC }] },
    moveu: { data: [{ id: LEAD }] },
    lead: { id: LEAD, stage_id: CURRENT_STAGE, pipeline_id: PIPELINE, status: "open", contact_id: null },
  };
  h.banco = bancoFalso(responder);
});

describe("webhook do pagamento do cliente final", () => {
  it("provider outside the list: 404, without touching the database", async () => {
    const r = await deliver({ provedor: "outro" });
    expect(r.status).toBe(404);
    expect(h.banco.cadeias).toEqual([]);
  });

  it("⭐ `link_de_pagamento` module off: 404, and the receipt is not even read", async () => {
    h.ligado = false;
    const r = await deliver();
    expect(r.status).toBe(404);
    expect(h.banco.cadeias).toEqual([]);
  });

  it("⭐ PANEL notification (paid WITHOUT event_type), parameters out of order: confirms ONCE and stores the `invoice_slug`", async () => {
    const r = await deliver();
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: unknown }).data).toMatchObject({ recebido: true, status: "paga", negocio: "movido" });

    // The row was found by the URL's id, not by a provider id.
    const leitura = h.banco.cadeias.find((c) => c.tabela === "pagamento_recebimentos" && operacao(c) === "select")!;
    expect(leitura.passos.filter((p) => p.metodo === "eq").map((p) => p.args)).toContainEqual(["id", REC]);

    const cas = h.banco.cadeias.filter((c) => c.tabela === "pagamento_recebimentos" && operacao(c) === "update");
    expect(cas).toHaveLength(1);
    expect(argumentos(cas[0]!, "update")?.[0]).toMatchObject({ status: "paga", external_id: "slug-da-cobranca" });
    expect(h.auditorias.filter((a) => a.action === "pagamento.confirmado")).toHaveLength(1);
  });

  it("⭐ the API link's `settled` also confirms (the settled/paid order is not guaranteed)", async () => {
    const r = await deliver({ corpo: apiNotification("settled") });
    expect(r.status).toBe(200);
    expect(writes().filter((c) => c.tabela === "pagamento_recebimentos")).toHaveLength(1);
  });

  it("⭐ redelivery after paid: 200 duplicated and NO write", async () => {
    m.linha = pending({ status: "paga", pago_em: new Date().toISOString(), external_id: "slug-da-cobranca" });
    const r = await deliver();
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: unknown }).data).toMatchObject({ duplicado: true });
    expect(writes()).toEqual([]);
  });

  it("`created` (the link appeared, nobody paid): 200 ignored and nothing changes", async () => {
    const r = await deliver({ corpo: apiNotification("created") });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: unknown }).data).toMatchObject({ ignorado: true, evento: "created" });
    expect(writes()).toEqual([]);
  });

  it("⭐ notification amount different from the recorded one: 200 with no effect (redelivering does not change the amount)", async () => {
    m.linha = pending({ valor_cents: 15000 });
    const r = await deliver();
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: unknown }).data).toMatchObject({ ignorado: "valor_divergente" });
    expect(writes()).toEqual([]);
    expect(h.auditorias).toEqual([]);
  });

  describe("proof of origin", () => {
    it("⭐ no secret: 401 and nothing changes", async () => {
      const r = await deliver({ query: `?r=${REC}` });
      expect(r.status).toBe(401);
      expect(writes()).toEqual([]);
    });

    it("⭐ secret from ANOTHER receipt: 401 and nothing changes", async () => {
      const r = await deliver({ query: `?r=${REC}&t=${novoTokenDoAviso().token}` });
      expect(r.status).toBe(401);
      expect(writes()).toEqual([]);
    });

    it("⭐ a nonexistent receipt answers the SAME as a wrong secret (it does not confirm what exists)", async () => {
      m.linha = null;
      const r = await deliver();
      expect(r.status).toBe(401);
      expect(writes()).toEqual([]);
    });

    it("⭐ no `r` or an `r` out of shape: 401 without querying the database", async () => {
      for (const query of [`?t=${TOKEN}`, `?t=${TOKEN}&r=nao-e-uuid`]) {
        const r = await deliver({ query });
        expect(r.status).toBe(401);
      }
      expect(h.banco.cadeias).toEqual([]);
    });

    it("⭐ FAIL CLOSED: a wrong header does NOT fall back to the right secret in the URL", async () => {
      const r = await deliver({ headers: { "x-webhook-token": "errado" } });
      expect(r.status).toBe(401);
      expect(writes()).toEqual([]);
    });

    it("secret in the header that checks out: accepts", async () => {
      const r = await deliver({ query: `?r=${REC}`, headers: { "x-webhook-token": TOKEN } });
      expect(r.status).toBe(200);
    });

    it("refusals in a row overflow the IP bucket: 429 with Retry-After", async () => {
      h.permitido = false;
      const r = await deliver({ query: `?r=${REC}&t=errado` });
      expect(r.status).toBe(429);
      expect(r.headers.get("Retry-After")).toBe("60");
      expect(h.baldes).toEqual(["pagamento-webhook-recusado:10.0.0.1"]);
    });

    it("⭐ the refusal log carries neither the secret nor the URL", async () => {
      await deliver({ query: `?r=${REC}&t=segredo-que-nao-pode-vazar` });
      expect(JSON.stringify(h.aviso.mock.calls)).not.toContain("segredo-que-nao-pode-vazar");
    });
  });

  it("database down while reading the receipt: 500 (the provider redelivers) and nothing changes", async () => {
    h.banco = bancoFalso((c) => (c.tabela === "pagamento_recebimentos" ? { error: { code: "XX000", message: "queda" } } : {}));
    const r = await deliver();
    expect(r.status).toBe(500);
    expect(writes()).toEqual([]);
  });

  it("body too large: 413 before touching the database", async () => {
    const r = await deliver({ headers: { "content-length": String(2_000_000) } });
    expect(r.status).toBe(413);
    expect(h.banco.cadeias).toEqual([]);
  });

  it("origin checked and a body that is not JSON: 400 with no write", async () => {
    const r = await deliver({ corpo: "nao-e-json" });
    expect(r.status).toBe(400);
    expect(writes()).toEqual([]);
  });

  it("a paying event without a payment id: 400 with no write", async () => {
    const r = await deliver({ corpo: JSON.stringify({ event_type: "paid", amount: 100 }) });
    expect(r.status).toBe(400);
    expect(writes()).toEqual([]);
  });
});
