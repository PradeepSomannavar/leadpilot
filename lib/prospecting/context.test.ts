import { describe, expect, it } from "vitest";

import type { Queryable } from "@/lib/agent-engine/queue/queue";
import { prospectingConversationContext } from "@/lib/prospecting/context";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "99999999-9999-4999-8999-999999999999";
const CONVERSATION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function configOfCampaign(extra: Record<string, unknown> = {}) {
  return {
    agent_id: "22222222-2222-4222-8222-222222222222",
    channel_session_id: "33333333-3333-4333-8333-333333333333",
    pipeline_id: "44444444-4444-4444-8444-444444444444",
    stage_id: "55555555-5555-4555-8555-555555555555",
    qualified_stage_id: "66666666-6666-4666-8666-666666666666",
    instruction: "Apresente o serviço para clínicas da região.",
    qualification: "Confirmar se a clínica recebe agendamentos pelo WhatsApp.",
    legal_basis_ref: "legitimo-interesse",
    ...extra,
  };
}

function databaseWith(config: unknown, queries: unknown[][]): Queryable {
  return {
    query: async (_sql: string, params: unknown[]) => {
      queries.push(params);
      return { rows: [{ config, exit_offered_at: null }] };
    },
  } as unknown as Queryable;
}

const ROW_OF_OFFERS = "What this campaign sells, in order:";

describe("prospectingConversationContext — offer context read by the agent", () => {
  it("Three offers include all three screen labels in campaign order", async () => {
    const queriesLocal: unknown[][] = [];
    const text = await prospectingConversationContext(
      databaseWith(configOfCampaign({ ofertas: ["site", "automacao_crm", "automacao_n8n"] }), queriesLocal),
      ORG_A,
      CONVERSATION,
    );
    expect(text).toContain(
      `${ROW_OF_OFFERS} Professional website; Support automation (CRM); Automations and integrations (N8N).`,
    );
  });

  it("Stored priority determines offer order in the text", async () => {
    const textLocal = await prospectingConversationContext(
      databaseWith(configOfCampaign({ ofertas: ["automacao_n8n", "site"] }), []),
      ORG_A,
      CONVERSATION,
    );
    expect(textLocal).toContain(
      `${ROW_OF_OFFERS} Automations and integrations (N8N); Professional website.`,
    );
  });

  it.each([
    ["sem a chave `ofertas` (configuração de antes)", configOfCampaign()],
    ["só site marcado (o padrão da tela)", configOfCampaign({ ofertas: ["site"] })],
  ])("Campaign %s keeps previous context without an offers line", async (_case, config) => {
    const textLocal2 = await prospectingConversationContext(databaseWith(config, []), ORG_A, CONVERSATION);
    expect(textLocal2).not.toContain(ROW_OF_OFFERS);
    expect(textLocal2).not.toContain("Professional website");
    expect(textLocal2).toContain(
      "Qualification criteria to confirm with the person: Confirmar se a clínica recebe agendamentos pelo WhatsApp.\nTalk naturally, one question at a time.",
    );
  });

  it("Other context is unchanged; offers appear between criteria and natural conversation", async () => {
    const textLocal3 = await prospectingConversationContext(
      databaseWith(configOfCampaign({ ofertas: ["site", "automacao_crm"] }), []),
      ORG_A,
      CONVERSATION,
    );
    const positionOfCriteria = textLocal3.indexOf("Qualification criteria to confirm with the person:");
    const positionOfRow = textLocal3.indexOf(ROW_OF_OFFERS);
    const positionOfConversation = textLocal3.indexOf("Talk naturally, one question at a time.");
    expect(positionOfCriteria).toBeGreaterThan(0);
    expect(positionOfRow).toBeGreaterThan(positionOfCriteria);
    expect(positionOfConversation).toBeGreaterThan(positionOfRow);
    expect(textLocal3).toContain("Goal defined by the operator: Apresente o serviço para clínicas da região.");
  });

  it("Isolation: campaign query uses the supplied organization", async () => {
    const queriesLocal2: unknown[][] = [];
    await prospectingConversationContext(databaseWith(configOfCampaign(), queriesLocal2), ORG_A, CONVERSATION);
    expect(queriesLocal2).toHaveLength(1);
    expect(queriesLocal2[0]?.[0]).toBe(ORG_A);
    expect(queriesLocal2[0]).not.toContain(ORG_B);
  });
});

describe("prospectingConversationContext — choosing among multiple campaigns", () => {
  it("SQL orders by latest attempt with nulls last before `limit 1`", async () => {
    const sqls: string[] = [];
    const db = {
      query: async (sql: string) => {
        sqls.push(sql);
        return { rows: [{ config: configOfCampaign(), exit_offered_at: null }] };
      },
    } as unknown as Queryable;
    await prospectingConversationContext(db, ORG_A, CONVERSATION);
    expect(sqls).toHaveLength(1);
    expect(sqls[0]).toMatch(/order by p\.attempted_at desc nulls last limit 1$/);
  });
});
