import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/customer-service/fronteira-server", () => ({ guardServiceEffect: vi.fn(async () => {}) }));
vi.mock("@/lib/leads/agent-activity", () => ({
  emitAgentActivityForContact: vi.fn(async () => ({ routed: true })),
}));
vi.mock("@/lib/agent-engine/cron/scheduler", () => ({ cancelPendingCronsForLead: vi.fn(async () => {}) }));

import { performHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";

const queries: Array<{ sql: string; params: unknown[] }> = [];


const db = {
  query: vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    return { rows: [], rowCount: 0 };
  }),
};

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log };

beforeEach(() => {
  queries.length = 0;
  db.query.mockClear();
});

async function pass(optsExtra: Record<string, unknown>): Promise<void> {
  await performHumanHandoff(
    db as never,
    { tenantId: "org1", leadId: "cont1", conversationId: "conv1" },
    {
      reason: "report_readiness",
      conversationSummary: "resumo",
      log: log as never,
      ...optsExtra,
    } as never,
  );
}


const COLUMNS = [
  "organization_id",
  "contact_id",
  "conversation_id",
  "caso_id",
  "motor",
  "origem",
  "motivo_codigo",
  "title",
  "body",
  "notes",
  "content",
  "tentativas",
  "cliente_avisado",
  "aviso_motivo_codigo",
];

function rowOfHandoff(): Record<string, unknown> {
  const insert = queries.find((c) => /insert into passagens_de_atendimento/.test(c.sql));
  expect(insert, "a passagem não foi gravada").toBeTruthy();
  return Object.fromEntries(COLUMNS.map((c, i) => [c, insert!.params[i]]));
}

function recordedHandoff(): boolean {
  return queries.some((c) => /insert into passagens_de_atendimento/.test(c.sql));
}

describe("handoff with collected data (without model tool)", () => {
  it("records ONE pass: manual_verification reason, native_runtime origin, fields in the body", async () => {
    await pass({ camposColetados: { nome: "Maria", exame: "Hemograma" } });
    const row = rowOfHandoff();
    expect(row.origem).toBe("runtime_nativo");
    expect(row.motivo_codigo).toBe("verificacao_manual");
    expect(String(row.body)).toContain("• nome: Maria");
    expect(String(row.body)).toContain("• exame: Hemograma");
    expect(String(row.title)).toBe("Collected data: nome, exame");
  });

  it("no fields collected: NO traversal — the legacy byte-by-byte path", async () => {
    await pass({});
    expect(recordedHandoff()).toBe(false);
  });

  it("all blank fields also do not open passage (collection without result)", async () => {
    await pass({ camposColetados: { nome: "   " } });
    expect(recordedHandoff()).toBe(false);
  });

  it("with declared traversal (template toolpath), fields do NOT open a second line", async () => {
    await pass({
      camposColetados: { nome: "Maria" },
      passagem: {
        origem: "ferramenta_do_modelo",
        motivoCodigo: "requested_human",
        briefing: { body: "b", title: null, notes: null, content: null, tentativas: [] },
      },
    });
    const inserts = queries.filter((c) => /insert into passagens_de_atendimento/.test(c.sql));
    expect(inserts.length).toBe(1);

    expect(inserts[0]!.params[6]).toBe("requested_human");
  });

  it("the warning from the Center remains SHORT — the fields do not go to the body handed over to any agent", async () => {
    await pass({ camposColetados: { nome: "Maria" } });
    const inbox = queries.find((c) => /insert into agent_inbox_items/.test(c.sql));
    expect(inbox, "o aviso da Central não saiu").toBeTruthy();
    expect(String(inbox!.params[2])).not.toContain("Maria");

    expect(String(inbox!.params[2])).toContain("report_readiness");
  });

  it("the order of effects remains: passage before the Central's warning", async () => {
    await pass({ camposColetados: { nome: "Maria" } });
    const idxHandoff = queries.findIndex((c) => /insert into passagens_de_atendimento/.test(c.sql));
    const idxNotice = queries.findIndex((c) => /insert into agent_inbox_items/.test(c.sql));
    expect(idxHandoff).toBeGreaterThanOrEqual(0);
    expect(idxNotice).toBeGreaterThan(idxHandoff);
  });
});
