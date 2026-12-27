import { describe, expect, it } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

interface Call {
  sql: string;
  params: unknown[];
}

function dbFalse(decisions: unknown[], contact = [{ name: "Carlos" }]) {
  const calls: Call[] = [];
  return {
    chamadas: calls,
    db: {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes("from contacts")) {
          return {
            rows: contact.map(() => ({
              name: "Carlos",
              display_name: null,
              email: null,
              phone_number: "+5511900000000",
              tags: [],
              is_blocked: false,
              source: "whatsapp",
              consent: null,
              is_anonymized: false,
            })),
          };
        }
        if (sql.includes("from crm_lead_activities")) return { rows: decisions };
        return { rows: [] };
      },
    },
  };
}

const KNOBS = { historyLimit: 20, maxTokens: 1_000 };
const ENTRY = { tenantId: "org-1", leadId: "contato-1", fuso: "America/Sao_Paulo" };

describe("last_human_decision in turn context", () => {
  it("the key exists even without any decision", async () => {
    const { db } = dbFalse([]);
    const r = await getLeadContext(db as never, {} as never, ENTRY, KNOBS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect("last_human_decision" in r.context).toBe(true);
    expect(r.context.last_human_decision).toBeNull();
  });

  it("the latest decision arrives with action, meaning and when", async () => {
    const { db } = dbFalse([
      {
        type: "next_action_dismissed",
        payload: { next_action: "ligar para o Carlos amanhã" },
        reason: "Descartou: ligar para o Carlos amanhã",
        performed_at: "2026-07-25T10:23:35Z",
      },
    ]);
    const r = await getLeadContext(db as never, {} as never, ENTRY, KNOBS);
    if (!r.ok) throw new Error("contexto falhou");
    expect(r.context.last_human_decision).toEqual({
      action: "ligar para o Carlos amanhã",
      decision: "dismissed",
      at: "2026-07-25T10:23:35Z",
    });
  });

  it("decision without WHAT does not become half information", async () => {


    const { db } = dbFalse([
      {
        type: "next_action_approved",
        payload: {},
        reason: "Aprovou: algo",
        performed_at: "2026-07-25T10:23:35Z",
      },
    ]);
    const r = await getLeadContext(db as never, {} as never, ENTRY, KNOBS);
    if (!r.ok) throw new Error("contexto falhou");
    expect(r.context.last_human_decision).toBeNull();
  });

  it("the search is scoped by org AND contact — someone else's decision does not leak", async () => {
    const { db, chamadas: calls } = dbFalse([]);
    await getLeadContext(db as never, {} as never, ENTRY, KNOBS);
    const search = calls.find((c) => c.sql.includes("from crm_lead_activities"));
    expect(search).toBeDefined();
    expect(search!.params).toEqual(["org-1", "contato-1"]);
    expect(search!.sql).toContain("organization_id = $1");
    expect(search!.sql).toContain("contact_id = $2");
  });
});
