import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auditSpy, encerraDemandaSpy: closesRequestSpy } = vi.hoisted(() => ({
  auditSpy: vi.fn(async (_e: { metadata?: Record<string, unknown> }) => undefined),
  encerraDemandaSpy: vi.fn(async (..._args: unknown[]) => undefined),
}));
vi.mock("@/lib/audit", () => ({ audit: auditSpy }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/leads/encerramento", () => ({ encerraDemanda: closesRequestSpy }));

import { desfazerSemInteresse, registrarSemInteresse } from "@/lib/lgpd/registrar-sem-interesse";
import { consentComSemInteresse } from "@/lib/lgpd/sem-interesse";

const ORG = "org-1";
const CONTACT = "contato-1";

type Filter = [metodo: string, coluna: string, valor: unknown];
interface Op {
  tabela: string;
  tipo: "select" | "update" | "insert";
  payload?: Record<string, unknown>;
  filtros: Filter[];
}

interface State {
  contato: { id: string; consent: unknown; is_anonymized: boolean; updated_at: string } | null;
  leads: Array<{ id: string; pipeline_id: string }>;
  inscricoes: Array<{ id: string; status: string; current_node_id: string; conversation_id: string | null }>;
  conversas: Array<{ id: string; metadata: unknown }>;

  concorrente?: (consent: Record<string, unknown>) => Record<string, unknown>;
  chavesDeEvento: Set<string>;

  falhasNoUpdateDaInscricao?: number;

  outroEncerraAntesDoUpdate?: boolean;
}

let state: State;
let ops: Op[];

function valueOf(op: Op, column: string): unknown {
  return op.filtros.find(([m, c]) => m === "eq" && c === column)?.[2];
}

function reply(op: Op): { data: unknown; error: unknown } {
  if (op.tabela === "contacts" && op.tipo === "select") {
    if (valueOf(op, "organization_id") !== ORG) return { data: null, error: null };
    return { data: state.contato ? { ...state.contato } : null, error: null };
  }
  if (op.tabela === "contacts" && op.tipo === "update") {
    const c = state.contato;
    if (!c || valueOf(op, "organization_id") !== ORG || valueOf(op, "id") !== c.id) return { data: [], error: null };
    if (state.concorrente) {
      c.consent = state.concorrente(c.consent as Record<string, unknown>);
      c.updated_at = "2026-11-14T12:00:09.000Z";
      state.concorrente = undefined;
    }
    const required = valueOf(op, "updated_at");
    if (required !== undefined && required !== c.updated_at) return { data: [], error: null };
    c.consent = op.payload?.consent;
    c.updated_at = `2026-11-14T12:01:${String(ops.length).padStart(2, "0")}.000Z`;
    return { data: [{ id: c.id }], error: null };
  }
  if (op.tabela === "crm_leads") return { data: state.leads, error: null };
  if (op.tabela === "crm_pipelines") return { data: [{ id: "funil-1", settings: {} }], error: null };
  if (op.tabela === "followup_enrollments" && op.tipo === "select") return { data: state.inscricoes, error: null };
  if (op.tabela === "followup_enrollments" && op.tipo === "update") {
    if (state.falhasNoUpdateDaInscricao) {
      state.falhasNoUpdateDaInscricao -= 1;
      return { data: null, error: { code: "57014", message: "statement timeout" } };
    }
    const i = state.inscricoes.find((x) => x.id === valueOf(op, "id"));
    if (i && state.outroEncerraAntesDoUpdate) i.status = "cancelled";
    if (!i || !["active", "waiting_reply", "paused_handoff", "dormente", "coletando", "paused_manual"].includes(i.status))
      return { data: [], error: null };
    i.status = String(op.payload?.status);
    return { data: [{ id: i.id }], error: null };
  }
  if (op.tabela === "conversations") return { data: state.conversas, error: null };
  if (op.tabela === "followup_enrollment_events") {
    const key = String(op.payload?.idempotency_key);
    if (state.chavesDeEvento.has(key)) return { data: null, error: { code: "23505", message: "dup" } };
    state.chavesDeEvento.add(key);
    return { data: null, error: null };
  }
  return { data: null, error: null };
}

function databaseFake(): never {
  return {
    from(table: string) {
      const op: Op = { tabela: table, tipo: "select", filtros: [] };
      let registered = false;
      const registers = () => {
        if (!registered) {
          ops.push(op);
          registered = true;
        }
        return Promise.resolve(reply(op));
      };
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (p: Record<string, unknown>) => {
          op.tipo = "update";
          op.payload = p;
          return chain;
        },
        insert: (p: Record<string, unknown>) => {
          op.tipo = "insert";
          op.payload = p;
          return registers();
        },
        eq: (c: string, v: unknown) => {
          op.filtros.push(["eq", c, v]);
          return chain;
        },
        in: (c: string, v: unknown) => {
          op.filtros.push(["in", c, v]);
          return chain;
        },
        maybeSingle: () => registers(),
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) => registers().then(ok, error),
      };
      return chain;
    },
  } as never;
}

const REQUEST = {
  organizationId: ORG,
  contactId: CONTACT,
  origem: "conversa_de_prospeccao" as const,
  actor: { type: "webhook_source" as const, id: "canal-inbound" },
  requestId: "req-1",
  conversationId: "conv-prosp",
  campanhaId: "campanha-1",
};

const opsOf = (table: string, type?: Op["tipo"]) =>
  ops.filter((o) => o.tabela === table && (!type || o.tipo === type));

beforeEach(() => {
  vi.clearAllMocks();
  ops = [];
  state = {
    contato: {
      id: CONTACT,
      consent: { marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" } },
      is_anonymized: false,
      updated_at: "2026-11-14T12:00:00.000Z",
    },
    leads: [{ id: "lead-prosp", pipeline_id: "funil-1" }],
    inscricoes: [],
    conversas: [],
    chavesDeEvento: new Set(),
  };
});

describe("registrarSemInteresse", () => {
  it("stores, audits and closes prospecting deal", async () => {
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toMatchObject({ gravado: true, negociosFechados: 1 });
    const marketing = (state.contato?.consent as Record<string, Record<string, unknown>>).marketing;
    expect(marketing).toMatchObject({ granted: false, motivo: "sem_interesse", origem: "conversa_de_prospeccao" });
    expect(marketing?.anterior).toEqual({ granted: true, granted_at: "2026-01-01T00:00:00.000Z" });
    expect(auditSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy.mock.calls[0]?.[0]?.metadata).toMatchObject({ consentimento: "recusado", origem: "conversa_de_prospeccao" });
    expect(closesRequestSpy).toHaveBeenCalledTimes(1);
  });

  it("fence: every read/write carries organization_id (and contact id in contacts)", async () => {
    state.inscricoes = [{ id: "insc-1", status: "waiting_reply", current_node_id: "n1", conversation_id: "conv-x" }];
    state.conversas = [{ id: "conv-x", metadata: { prospecting_campaign_id: "campanha-0" } }];
    await registrarSemInteresse(databaseFake(), REQUEST);
    const withFence = ops.filter((o) => o.tipo !== "insert");
    expect(withFence.length).toBeGreaterThan(4);
    for (const op of withFence) expect([op.tabela, valueOf(op, "organization_id")]).toEqual([op.tabela, ORG]);
    for (const op of opsOf("contacts")) expect(valueOf(op, "id")).toBe(CONTACT);
    for (const op of opsOf("followup_enrollment_events", "insert"))
      expect(op.payload?.organization_id).toBe(ORG);
  });

  it("anonymized contact: nothing stored, audited or closed", async () => {
    if (state.contato) state.contato.is_anonymized = true;
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toEqual({ gravado: false, motivo: "anonimizado" });
    expect(opsOf("contacts", "update")).toHaveLength(0);
    expect(auditSpy).not.toHaveBeenCalled();
    expect(closesRequestSpy).not.toHaveBeenCalled();
  });

  it("repeating message neither stores nor audits again but closes open deal again", async () => {
    if (state.contato)
      state.contato.consent = consentComSemInteresse({}, { agora: "2026-11-14T11:00:00.000Z", origem: "ficha" });
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toMatchObject({ gravado: false, motivo: "ja_recusado", negociosFechados: 1 });
    expect(opsOf("contacts", "update")).toHaveLength(0);
    expect(auditSpy).not.toHaveBeenCalled();
    expect(closesRequestSpy).toHaveBeenCalledTimes(1);
  });

  it("rejection from acquisition is outside this rule: does not close deal", async () => {
    if (state.contato) state.contato.consent = { marketing: { granted: false, declined_at: "2026-10-01T00:00:00.000Z" } };
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toMatchObject({ gravado: false, motivo: "ja_recusado", negociosFechados: 0 });
    expect(closesRequestSpy).not.toHaveBeenCalled();
  });

  it("failed enrollment UPDATE: repeated message completes service (event does not lock key)", async () => {
    state.inscricoes = [{ id: "insc-da-frase", status: "waiting_reply", current_node_id: "n1", conversation_id: "conv-prosp" }];
    state.falhasNoUpdateDaInscricao = 1;
    const first = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(first).toMatchObject({ gravado: true, followupsEncerrados: 0 });
    expect(opsOf("followup_enrollment_events", "insert")).toHaveLength(0);

    const second = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(second).toMatchObject({ gravado: false, motivo: "ja_recusado", followupsEncerrados: 1 });
    expect(state.inscricoes[0]?.status).toBe("cancelled");
    expect(opsOf("followup_enrollment_events", "insert")).toHaveLength(1);
  });

  it("enrollment already closed elsewhere: no false closed entry in timeline", async () => {
    state.inscricoes = [{ id: "insc-da-frase", status: "waiting_reply", current_node_id: "n1", conversation_id: "conv-prosp" }];
    state.outroEncerraAntesDoUpdate = true;
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toMatchObject({ gravado: true, followupsEncerrados: 0 });
    expect(opsOf("followup_enrollment_events", "insert")).toHaveLength(0);
  });

  it("follow-up: prospecting enrollment ends; service and conversationless enrollments remain", async () => {
    state.inscricoes = [
      { id: "insc-da-frase", status: "waiting_reply", current_node_id: "n1", conversation_id: "conv-prosp" },
      { id: "insc-outra-campanha", status: "dormente", current_node_id: "n2", conversation_id: "conv-x" },
      { id: "insc-atendimento", status: "active", current_node_id: "n3", conversation_id: "conv-atend" },
      { id: "insc-sem-conversa", status: "active", current_node_id: "n4", conversation_id: null },
    ];
    state.conversas = [
      { id: "conv-x", metadata: { prospecting_campaign_id: "campanha-0" } },
      { id: "conv-atend", metadata: { origem: "inbox" } },
    ];
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toMatchObject({ gravado: true, followupsEncerrados: 2 });
    const canceled = opsOf("followup_enrollments", "update").map((o) => valueOf(o, "id"));
    expect(canceled.sort()).toEqual(["insc-da-frase", "insc-outra-campanha"]);
    for (const o of opsOf("followup_enrollments", "update"))
      expect(o.payload).toMatchObject({ status: "cancelled", outcome: "opted_out", cancel_reason: "sem_interesse" });
    expect(opsOf("followup_enrollment_events", "insert").map((o) => o.payload?.event_type)).toEqual([
      "cancelled_sem_interesse",
      "cancelled_sem_interesse",
    ]);
  });

  it("concurrent write between read and save is not erased: rereads and overlays it", async () => {
    state.concorrente = (consent) => ({ ...consent, profiling: { granted: true } });
    const r = await registrarSemInteresse(databaseFake(), REQUEST);
    expect(r).toMatchObject({ gravado: true });
    const consent = state.contato?.consent as Record<string, Record<string, unknown>>;
    expect(consent.profiling).toEqual({ granted: true });
    expect(consent.marketing).toMatchObject({ motivo: "sem_interesse" });
    expect(opsOf("contacts", "update")).toHaveLength(2);
    expect(auditSpy).toHaveBeenCalledTimes(1);
  });
});

describe("desfazerSemInteresse", () => {
  it("restores prior consent and audits 'recusa_desfeita' with fence", async () => {
    if (state.contato)
      state.contato.consent = consentComSemInteresse(
        { marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" }, transactional: { granted: true } },
        { agora: "2026-11-14T11:00:00.000Z", origem: "ficha" },
      );
    const r = await desfazerSemInteresse(databaseFake(), {
      organizationId: ORG,
      contactId: CONTACT,
      actor: { type: "user", id: "admin-1" },
      requestId: "req-2",
    });
    expect(r).toEqual({ desfeito: true });
    expect(state.contato?.consent).toEqual({
      marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" },
      transactional: { granted: true },
    });
    expect(auditSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy.mock.calls[0]?.[0].metadata).toMatchObject({ consentimento: "recusa_desfeita" });
    for (const op of opsOf("contacts")) {
      expect(valueOf(op, "organization_id")).toBe(ORG);
      expect(valueOf(op, "id")).toBe(CONTACT);
    }
  });

  it("acquisition rejection cannot be undone here", async () => {
    if (state.contato) state.contato.consent = { marketing: { granted: false, declined_at: "2026-10-01T00:00:00.000Z" } };
    const r = await desfazerSemInteresse(databaseFake(), {
      organizationId: ORG,
      contactId: CONTACT,
      actor: { type: "user", id: "admin-1" },
      requestId: "req-3",
    });
    expect(r).toEqual({ desfeito: false, motivo: "sem_recusa" });
    expect(opsOf("contacts", "update")).toHaveLength(0);
    expect(auditSpy).not.toHaveBeenCalled();
  });
});
