import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  argumentos,
  bancoFalso,
  operacao,
  type BancoFalso,
  type Cadeia,
  type Resposta,
} from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ erro: vi.fn(), aviso: vi.fn(), auditorias: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.aviso, error: h.erro, info: vi.fn() } }));
vi.mock("@/lib/audit", () => ({
  audit: async (entry: Record<string, unknown>) => {
    h.auditorias.push(entry);
  },
}));

import { confirmarPagamento, lerRecebimentoDoAviso } from "./confirmar";
import type { Recebimento } from "./registrar";

const ORG = "cccccccc-0000-4000-8000-000000000001";
const CONV = "cccccccc-0000-4000-8000-000000000002";
const LEAD = "cccccccc-0000-4000-8000-000000000004";
const REC = "cccccccc-0000-4000-8000-000000000005";
const STAGE_WON = "cccccccc-0000-4000-8000-000000000007";
const STAGE_CURRENT = "cccccccc-0000-4000-8000-000000000008";
const PIPELINE = "cccccccc-0000-4000-8000-000000000009";
const CONTACT = "cccccccc-0000-4000-8000-00000000000a";

const WHEN = new Date("2026-10-27T12:00:00Z");

const pending = (over: Partial<Recebimento> = {}): Recebimento => ({
  id: REC,
  organization_id: ORG,
  conversation_id: CONV,
  lead_id: LEAD,
  provedor: "infinitepay",
  external_id: null,
  valor_cents: 15000,
  moeda: "BRL",
  status: "pendente",
  pago_em: null,
  ...over,
});

interface World {
  linhas: Recebimento[];
  cas: Resposta;
  moveu: Resposta;
  etapa: { id: string; name: string } | null;
  lead: {
    id: string;
    stage_id: string | null;
    pipeline_id: string | null;
    status: string;
    contact_id: string | null;
    custom_fields?: Record<string, unknown> | null;
  } | null;

  statusNoFecho?: string;
  /** `crm_pipelines.settings` — é dele que a régua de campos obrigatórios lê. */
  settings: Record<string, unknown> | null;
  atividade: Resposta;
}

let m: World;
let database: BancoFalso;
let readsOfDeal = 0;

function respond(c: Cadeia): Resposta {
  const op = operacao(c);
  if (c.tabela === "pagamento_recebimentos") {
    if (op === "update") return m.cas;
    return { data: m.linhas };
  }
  if (c.tabela === "crm_stages") return { data: m.etapa };
  if (c.tabela === "crm_leads") {
    if (op === "update") return m.moveu;
    readsOfDeal += 1;
    if (readsOfDeal > 1 && m.lead && m.statusNoFecho) return { data: { ...m.lead, status: m.statusNoFecho } };
    return { data: m.lead };
  }
  if (c.tabela === "crm_pipelines") return { data: { settings: m.settings } };
  if (c.tabela === "crm_lead_activities") return m.atividade;
  return {};
}

const chains = (table: string) => database.cadeias.filter((c) => c.tabela === table);
const writes = (table: string) => chains(table).filter((c) => operacao(c) !== "select");

beforeEach(() => {
  vi.clearAllMocks();
  h.auditorias = [];
  readsOfDeal = 0;
  m = {
    linhas: [pending()],
    cas: { data: [{ id: REC }] },
    moveu: { data: [{ id: LEAD }] },
    etapa: { id: STAGE_WON, name: "Pago" },
    lead: { id: LEAD, stage_id: STAGE_CURRENT, pipeline_id: PIPELINE, status: "open", contact_id: CONTACT },
    atividade: { data: null },
    settings: null,
  };
  database = bancoFalso(respond);
});


const request = (over: Partial<Recebimento> = {}, valueNotifiedCents: number | null = 15000) => ({
  recebimento: m.linhas[0] ? { ...m.linhas[0], ...over } : pending(over),
  idNoProvedor: "slug-123",
  valorAvisadoCents: valueNotifiedCents,
  quando: WHEN,
});

describe("confirmar the pagamento", () => {
  it("⭐ aviso válido: marca paga the vez, move the negócio and escreve the row in the timeline", async () => {
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r).toMatchObject({ ok: true, efeito: "pago" });
    if (!r.ok || r.efeito !== "pago") return;
    expect(r.recebimento.status).toBe("paga");
    expect(r.movido).toEqual({ moveu: true });



    const cas = argumentos(chains("pagamento_recebimentos").find((c) => operacao(c) === "update")!, "update")?.[0];
    expect(cas).toMatchObject({ status: "paga", external_id: "slug-123" });
    const filter = chains("pagamento_recebimentos").find((c) => operacao(c) === "update")!;
    expect(filter.passos.filter((p) => p.metodo === "eq").map((p) => p.args)).toContainEqual(["status", "pendente"]);


    const rows = chains("crm_lead_activities").map(
      (c) => argumentos(c, "insert")?.[0] as { type: string; reason: string; payload: { movimento: { moveu: boolean } } },
    );
    const activities = rows.find((l) => l.type === "payment_confirmed")!;
    expect(rows.filter((l) => l.type === "payment_confirmed")).toHaveLength(1);
    expect(activities.reason).toContain("Payment confirmed by the InfinitePay notification");
    expect(activities.payload.movimento.moveu).toBe(true);
  });

  it("⭐ evento REPETIDO (já pago): nada muda — without update, without etapa, without segunda row in the timeline", async () => {
    m.linhas = [pending({ status: "paga", pago_em: WHEN.toISOString() })];
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r).toEqual({ ok: true, efeito: "duplicado", status: "paga" });
    expect(writes("pagamento_recebimentos")).toEqual([]);
    expect(writes("crm_leads")).toEqual([]);
    expect(chains("crm_lead_activities")).toEqual([]);
  });

  it("⭐ CORRIDA: the compare-and-set atualiza zero rows (outra entrega chegou before) — nada acontece", async () => {
    m.cas = { data: [] };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r).toEqual({ ok: true, efeito: "duplicado", status: "paga" });
    expect(writes("crm_leads")).toEqual([]);
    expect(chains("crm_lead_activities")).toEqual([]);
  });

  it("⭐ ganhar by the pagamento é the same fecho of the botãthe Ganhar: writes the etapa of ganho, the row of encerramento and the auditoria `lead.won`", async () => {
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: true });
    const patch = argumentos(writes("crm_leads")[0]!, "update")?.[0] as { stage_id: string };
    expect(patch.stage_id).toBe(STAGE_WON);
    const types = chains("crm_lead_activities").map((c) => (argumentos(c, "insert")?.[0] as { type: string }).type);
    expect(types).toContain("demand_closed");
    expect(h.auditorias).toContainEqual(
      expect.objectContaining({ action: "lead.won", organizationId: ORG, resourceId: LEAD, actorUserId: null }),
    );
  });

  it("⭐ the RÉGUA of fields obrigatórios counts também aqui: funil exige field to the ganhar, the pagamento counts and the card NÃthe anda", async () => {
    m.settings = {
      fields: [{ key: "nota_fiscal", label: "Nota fiscal", type: "text", obrigatorio_em: { ao_ganhar: true } }],
    };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r).toMatchObject({ ok: true, efeito: "pago" });
    if (!r.ok || r.efeito !== "pago") return;
    expect(r.recebimento.status).toBe("paga");
    expect(r.movido).toMatchObject({ moveu: false, motivo: "campos_obrigatorios" });
    expect(JSON.stringify(r.movido)).toContain("Nota fiscal");
    expect(writes("crm_leads")).toEqual([]);
    expect(h.auditorias.filter((a) => a.action === "lead.won")).toEqual([]);

    const row = chains("crm_lead_activities")
      .map((c) => argumentos(c, "insert")?.[0] as { type: string; reason: string })
      .find((l) => l.type === "payment_confirmed")!;
    expect(row.reason).toContain("Nota fiscal");
  });

  it("reason of ganho exigido by the funil também segura the card (the mesma régua of the botãthe)", async () => {
    m.settings = { won_reason_required: true };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toMatchObject({ moveu: false, motivo: "campos_obrigatorios" });
    expect(writes("crm_leads")).toEqual([]);
  });

  it("alguém ganhou the negócio between the nossa reading and the fecho: `ja_esta_la`, nada reescrito", async () => {
    m.statusNoFecho = "won";
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "ja_esta_la" });
    expect(writes("crm_leads")).toEqual([]);
  });

  it("⭐ humano PERDEU the negócio between the nossa reading and the fecho: `conflito_humano`, and the desfecho dele vence", async () => {
    m.statusNoFecho = "lost";
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "conflito_humano" });
    expect(writes("crm_leads")).toEqual([]);
    expect(h.auditorias.filter((a) => a.action === "lead.won")).toEqual([]);
  });

  it("⭐ humano mexeu in the card between the reading and the write: `conflito_humano`, and the decisãthe dele vence", async () => {
    m.moveu = { data: [] };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "conflito_humano" });

    const upd = chains("crm_leads").find((c) => operacao(c) === "update")!;
    const eqs = upd.passos.filter((p) => p.metodo === "eq").map((p) => p.args);
    expect(eqs).toContainEqual(["stage_id", STAGE_CURRENT]);
    expect(eqs).toContainEqual(["status", "open"]);
    expect(h.auditorias.filter((a) => a.action === "lead.won")).toEqual([]);
  });

  it("funil without etapa of ganho: nãthe move (estado legítimo, nãthe error)", async () => {
    m.etapa = null;
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "sem_etapa_de_ganho" });
    expect(writes("crm_leads")).toEqual([]);
  });

  it("negócio já encerrado (ganho or perdido): nãthe reescreve the desfecho", async () => {
    m.lead!.status = "lost";
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "negocio_encerrado" });
    expect(writes("crm_leads")).toEqual([]);
  });

  it("without negócio vinculado: marca pago and nãthe escreve timeline (nãthe há negócio where escrever)", async () => {
    m.linhas = [pending({ lead_id: null })];
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "sem_negocio" });
    expect(chains("crm_leads")).toEqual([]);
    expect(chains("crm_lead_activities")).toEqual([]);
  });

  it("failure to the write the ganho: `falha_de_escrita`, and the pagamento continues pago", async () => {
    m.moveu = { error: { code: "XX000", message: "queda" } };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r.ok && r.efeito === "pago" && r.movido).toEqual({ moveu: false, motivo: "falha_de_escrita" });
    expect(h.aviso).toHaveBeenCalled();
  });

  it("failure to the marcar the pagamento: 500 (the provedor reentrega) and nada more é escrito", async () => {
    m.cas = { error: { code: "42501", message: "rls" } };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect(chains("crm_lead_activities")).toEqual([]);
  });


  it("⭐ valor of the aviso DIFERENTE of the registrado: nada marcado, nada movido", async () => {
    const r = await confirmarPagamento(database.cliente as never, request({}, 100));
    expect(r).toEqual({ ok: true, efeito: "valor_divergente" });
    expect(writes("pagamento_recebimentos")).toEqual([]);
    expect(writes("crm_leads")).toEqual([]);
    expect(chains("crm_lead_activities")).toEqual([]);
  });

  it("⭐ aviso without valor nãthe prova nada: nada marcado", async () => {
    const r = await confirmarPagamento(database.cliente as never, request({}, null));
    expect(r).toEqual({ ok: true, efeito: "valor_divergente" });
    expect(writes("pagamento_recebimentos")).toEqual([]);
  });

  it("the same pagamento of the provedor já confirmou OUTRO recebimento (índice único): nada more acontece", async () => {
    m.cas = { error: { code: "23505", message: "duplicate key" } };
    const r = await confirmarPagamento(database.cliente as never, request());
    expect(r).toEqual({ ok: true, efeito: "id_ja_usado" });
    expect(writes("crm_leads")).toEqual([]);
    expect(chains("crm_lead_activities")).toEqual([]);
  });
});

describe("achar the recebimento of the aviso", () => {
  it("⭐ by the id that veio in the URL and by the provedor — NEVER by the dado that outra company escreve", async () => {
    m.linhas = [pending()];
    database = bancoFalso(() => ({ data: { ...pending(), aviso_token_hash: "a".repeat(64) } }));
    const r = await lerRecebimentoDoAviso(database.cliente as never, "infinitepay", REC);
    expect(r).toMatchObject({ ok: true, recebimento: { id: REC, aviso_token_hash: "a".repeat(64) } });
    const reading = database.cadeias[0]!;
    const eqs = reading.passos.filter((p) => p.metodo === "eq").map((p) => p.args);
    expect(eqs).toEqual([
      ["id", REC],
      ["provedor", "infinitepay"],
    ]);
  });

  it("database that nãthe respondeu: `ok: false` (the rota returns 500 and the provedor reentrega)", async () => {
    database = bancoFalso(() => ({ error: { code: "XX000", message: "queda" } }));
    expect(await lerRecebimentoDoAviso(database.cliente as never, "infinitepay", REC)).toEqual({ ok: false });
  });
});
