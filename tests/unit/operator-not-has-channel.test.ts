import { describe, expect, it, vi } from "vitest";

import {
  OPERATOR_SYSTEM_PROMPT,
  pipelineCard,
  renderOperatorBriefing,
} from "@/lib/agent-engine/agent/operator-turn";
import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { BLOCKED_TOOL_IDS } from "@/lib/agent-engine/edge/crm/mcp-tools";
import type { TurnDeclaration } from "@/lib/agent-engine/agent/declaration";

describe("the Operator has no channel", () => {
  it("send_message is a NATIVE engine tool — there is no catalog id that links it", () => {
    expect(Object.keys(AGENT_TOOL_DEFS)).toContain("send_message");
    expect(TOOL_CATALOG.map((t) => t.name)).not.toContain("send_message");
  });

  it("the catalog sending tool is LOCKED by the bridge, for any paper", () => {


    expect(
      TOOL_CATALOG.map((t) => t.name),
      "controle: a tool de envio existe no catálogo",
    ).toContain("crm_send_whatsapp_message");



    expect(BLOCKED_TOOL_IDS.has("crm_send_whatsapp_message")).toBe(true);
  });

  it("the Operator system is explicit about not talking — belt, in addition to the absence", () => {
    expect(OPERATOR_SYSTEM_PROMPT).toContain("YOU DON'T TALK TO THE CUSTOMER.");
  });

  it("the Operator system MAY use system vocabulary — it is the inverse of the Conversator", () => {
    expect(OPERATOR_SYSTEM_PROMPT).toContain("CRM");
  });
});

describe("Operator briefing", () => {
  it("MISSING statement generates statement different from empty statement", () => {


    const ausente = renderOperatorBriefing(null, []);
    expect(ausente).toContain("The previous turn did NOT leave a statement of what happened (incomplete closing).");
    expect(ausente).toContain("When in doubt, do nothing");
  });

  it("promise with deadline arrives with the deadline — that’s what decides the action", () => {
    const d: TurnDeclaration = {
      intencoes: [{ o_que: "quer remarcar", evidencia: "não posso terça" }],
      promessas: [{ o_que: "confirmar o horário", prazo: "2026-08-08T12:00:00Z" }],
      nada_a_declarar: false,
    };
    const text = renderOperatorBriefing(d, d.promessas);
    expect(text).toContain("quer remarcar");
    expect(text).toContain("confirmar o horário — até 2026-08-08T12:00:00Z");
  });

  it("the evidence travels with the intention — without it the Operator would act on an unsupported statement", () => {
    const d: TurnDeclaration = {
      intencoes: [{ o_que: "desistiu por preço", evidencia: "tá caro demais pra mim" }],
      promessas: [],
      nada_a_declarar: false,
    };
    expect(renderOperatorBriefing(d, [])).toContain("tá caro demais pra mim");
  });

  it("order not to repeat what is already registered — the Conversator may have acted in the same turn", () => {


    const d: TurnDeclaration = { intencoes: [], promessas: [], nada_a_declarar: false };
    expect(renderOperatorBriefing(d, [])).toContain("Don't repeat what's already recorded.");
  });

  it("takes the REAL identifiers of the service (the model does not invent UUID)", () => {
    const text = renderOperatorBriefing(null, [], "", {
      leadId: "11111111-1111-4111-8111-111111111111",
      contactId: "33333333-3333-4333-8333-333333333333",
      conversationId: "22222222-2222-4222-8222-222222222222",
    });

    expect(text).toContain("lead_id=11111111-1111-4111-8111-111111111111");
    expect(text).toContain("contact_id=33333333-3333-4333-8333-333333333333");
    expect(text).toContain("conversation_id=22222222-2222-4222-8222-222222222222");
    expect(text).toContain("When using lead tools, use the `lead_id` above (the pipeline card) — never make up a UUID.");

    expect(renderOperatorBriefing(null, [])).not.toContain("lead_id=");
  });

  it("no funnel card: explicitly says not to call a lead tool", () => {
    const text = renderOperatorBriefing(null, [], "", {
      leadId: null,
      contactId: "33333333-3333-4333-8333-333333333333",
      conversationId: "22222222-2222-4222-8222-222222222222",
    });
    expect(text).toContain("lead_id=(no card)");
    expect(text).toContain("don't call lead tools");
  });
});

describe("pipelineCard — the lead_id that the briefing takes", () => {
  const ORG = "org-1";
  const lead = (id: string, status: string, last: string) => ({
    id,
    organization_id: ORG,
    pipeline_id: "p-1",
    status,
    last_activity_at: last,
    created_at: "2026-09-01T00:00:00Z",
  });
  const pool = (rows: unknown[]) => ({ query: vi.fn(async () => ({ rows })) });
  const log = () => ({ warn: vi.fn() });

  it("it's the OPEN deal — not the most recent one, which may be lost", async () => {
    const p = pool([lead("aberto", "open", "2026-09-10T00:00:00Z"), lead("perdido", "lost", "2026-09-20T00:00:00Z")]);
    expect(await pipelineCard(p as never, ORG, "ct-1", log())).toBe("aberto");
  });

  it("only closed business: no card", async () => {
    const p = pool([lead("ganho", "won", "2026-09-20T00:00:00Z")]);
    expect(await pipelineCard(p as never, ORG, "ct-1", log())).toBeNull();
  });

  it("reading that fails: no card, and the failure is in the log — it is not swallowed", async () => {
    const l = log();
    const p = { query: vi.fn(async () => Promise.reject(new Error("connection terminated"))) };
    expect(await pipelineCard(p as never, ORG, "ct-1", l)).toBeNull();
    expect(l.warn).toHaveBeenCalledWith(
      expect.stringContaining("card do funil"),
      expect.objectContaining({ error: "connection terminated" }),
    );
  });
});
