import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getLeadContext } from './get-lead-context';

// ─── last_proposal (N7) ─────────────────────────────────────────────────────

const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const CONTACT_ID = "11111111-1111-4111-8111-111111111111";

interface WorldOpts {

  propostas?: Array<Record<string, unknown>>;

  historico?: Array<Record<string, unknown>>;
}

function buildDb(opts: WorldOpts = {}) {
  const queries: string[] = [];
  const db = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    query: vi.fn(async (sql: string, _params: any[]) => {
      queries.push(sql);
      if (sql.includes("from contacts")) {
        return {
          rows: [{
            name: "Client", display_name: null, email: null, phone_number: "5511",
            tags: [], is_blocked: false, source: "whatsapp", consent: null, is_anonymized: false,
          }],
        };
      }
      if (sql.includes("crm_lead_activities")) return { rows: [] };
      if (sql.includes("from messages")) return { rows: opts.historico ?? [] };
      if (sql.includes("from demandas")) return { rows: [] };
      if (sql.includes("from crm_proposals")) {
        if (opts.propostas === undefined) throw new Error("relation crm_proposals does not exist");
        return { rows: opts.propostas };
      }


      if (sql.includes("from crm_leads")) return { rows: [] };
      throw new Error(`query não mockada: ${sql.slice(0, 60)}`);
    }),
  };
  return { db, consultas: queries };
}

const INPUT = { tenantId: TENANT_ID, leadId: CONTACT_ID, conversationId: "conv-1", fuso: "America/Sao_Paulo" };
const KNOBS = { historyLimit: 20, maxTokens: 1000 };

describe("getLeadContext — last_proposal (N7)", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("a deal with a REJECTED proposal reflects its status and reason in last_proposal (N7)", async () => {
    const { db } = buildDb({
      propostas: [{ status: "recusada", total_cents: 50000, decision_reason: "Preço acima do orçamento", numero: 1, ano: 2026 }],
    });
    const r = await getLeadContext(db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.context.last_proposal).toEqual({
        status: "recusada", total_cents: 50000, decision_reason: "Preço acima do orçamento", numero: 1, ano: 2026,
      });
    }
  });

  it("a deal WITHOUT a proposal outcome has null last_proposal", async () => {
    const { db, consultas: queries } = buildDb({ propostas: [] });
    const r = await getLeadContext(db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.context.last_proposal).toBeNull();
    // rascunho nunca é desfecho: a query só admite os 4 status com desfecho
    // real, no SQL (allowlist, não blocklist — status futuro não vaza).
    const proposalsSql = queries.find((s) => s.includes("from crm_proposals")) ?? "";
    expect(proposalsSql).toMatch(/status in \('enviada', 'aceita', 'recusada', 'vencida'\)/);
  });

  it("a failing crm_proposals query leaves last_proposal null while context building CONTINUES (fail-open)", async () => {
    const { db } = buildDb();
    const r = await getLeadContext(db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.context.last_proposal).toBeNull();
      expect(r.context.contact).toBeDefined();
    }
  });
});

describe("getLeadContext — group sender (#2729)", () => {
  const row = (o: Record<string, unknown>): Record<string, unknown> => ({
    type: "text",
    body: "oi",
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    media_derived_text: null,
    sent_at: new Date("2026-10-20T12:00:00Z"),
    metadata: null,
    ...o,
  });

  it("an inbound with group_sender receives `sender` (name and phone, without lid)", async () => {
    const { db } = buildDb({
      propostas: [],
      historico: [
        row({
          direction: "inbound",
          body: "bom dia",
          metadata: {
            raw_type: "chat",
            group_sender: { name: "Dona", phone: "+5511999990000", lid: "123456789012345" },
          },
        }),
        row({ direction: "outbound", body: "bom dia!", metadata: { raw_type: "chat" } }),
      ],
    });
    const r = await getLeadContext(db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;


    const received = r.context.messages.find((m) => m.direction === "inbound");
    expect(received).toMatchObject({ sender: { name: "Dona", phone: "+5511999990000" } });

    expect(JSON.stringify(r.context)).not.toContain("123456789012345");

    expect(r.context.messages.find((m) => m.direction === "outbound")).not.toHaveProperty("sender");
  });

  it("1:1 control: without group_sender, no message receives `sender`", async () => {
    const { db } = buildDb({
      propostas: [],
      historico: [row({ direction: "inbound", body: "bom dia" })],
    });
    const r = await getLeadContext(db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.context.messages[0]).not.toHaveProperty("sender");
  });

  it("malformed group_sender does not crash the turn: the message has no author", async () => {
    const { db } = buildDb({
      propostas: [],
      historico: [
        row({ direction: "inbound", metadata: { group_sender: { name: "", phone: "not-a-phone" } } }),
      ],
    });
    const r = await getLeadContext(db as never, {} as never, INPUT, KNOBS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.context.messages[0]).not.toHaveProperty("sender");
  });
});
