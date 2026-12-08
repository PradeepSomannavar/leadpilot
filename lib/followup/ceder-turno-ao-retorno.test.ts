import type pg from "pg";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { shouldYieldTurnToCallback } from "./ceder-turno-ao-retorno";

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const POINTER = "55555555-5555-4555-8555-555555555555";
const VERSION = "66666666-6666-4666-8666-666666666666";
const NOW = new Date("2026-09-20T12:00:00.000Z");

const request = {
  organizationId: ORG,
  contactId: CONTACT,
  conversationId: CONVERSATION,
  messageId: MSG,
  agora: NOW,
};

function pool(replies: Array<{ match: (sql: string) => boolean; rows: unknown[] }>): Pick<pg.Pool, "query"> {
  return {
    query: (async (sql: string) => {
      const hit = replies.find((r) => r.match(sql));
      return { rows: hit?.rows ?? [] };
    }) as pg.Pool["query"],
  };
}

const pointerQualifies = {
  match: (sql: string) => sql.includes("followup_flow_pointers"),
  rows: [
    {
      id: POINTER,
      active_version_id: VERSION,
      trigger_config: { kind: "inbound_after_silence", params: { threshold_minutes: 1440 } },
    },
  ],
};

const IN_OF_TRIGGER = {
  id: "t",
  type: "trigger",
  label: "Client came back",
  position: { x: 0, y: 0 },
  config: {},
};

function graphPublished(inValue: Record<string, unknown>) {
  return {
    match: (sql: string) => sql.includes("followup_flow_versions"),
    rows: [{ id: VERSION, graph: { nodes: [IN_OF_TRIGGER, inValue], edges: [] } }],
  };
}


const graphOfTextFixed = graphPublished({
  id: "a",
  type: "action",
  label: "Alert",
  position: { x: 0, y: 120 },
  config: { mode: "text", body: "Oi! Vi que você sumiu." },
});


const graphThatRequestsAi = graphPublished({
  id: "a",
  type: "action",
  label: "AI reply",
  position: { x: 0, y: 120 },
  config: { mode: "ai_message", prompt_hint: "retome a conversa" },
});

const nobodyArms = {
  match: (sql: string) => sql.includes("ai_agent_versions"),
  rows: [],
};

const conversationFree = {
  match: (sql: string) => sql.includes("from conversations"),
  rows: [
    {
      is_group: false,
      assignee_kind: "ai",
      bot_silenced_until: null,
      is_blocked: false,
      force_human: false,
      tags: [],
    },
  ],
};



const withoutLive = {
  match: (sql: string) => sql.includes("waiting_reply"),
  rows: [],
};

const inboundYesterday = {
  match: (sql: string) => sql.includes("from messages"),
  rows: [{ sent_at: new Date(NOW.getTime() - 2 * 24 * 60 * 60_000).toISOString() }],
};

const agentArms = {
  match: (sql: string) => sql.includes("ai_agent_versions"),
  rows: [{ agent_id: "aa", followup: { enabled: true, flow_pointer_ids: [POINTER] } }],
};

describe("deveCederTurnoAoRetorno", () => {
  it("unarmed pointers let agent turns continue", async () => {
    expect(await shouldYieldTurnToCallback(pool([]), request)).toBe(false);
  });

  it("query failures fail open and continue turn", async () => {
    const broken = {
      query: (async () => {
        throw new Error("db down");
      }) as pg.Pool["query"],
    };
    expect(await shouldYieldTurnToCallback(broken, request)).toBe(false);
  });

  it("qualified gap and armed gate without live enrollment yield turn", async () => {
    expect(
      await shouldYieldTurnToCallback(
        pool([pointerQualifies, conversationFree, withoutLive, inboundYesterday, agentArms, graphOfTextFixed]),
        request,
      ),
    ).toBe(true);
  });

  it("first-ever inbound does not yield; not a return", async () => {
    expect(
      await shouldYieldTurnToCallback(
        pool([
          pointerQualifies,
          conversationFree,
          withoutLive,
          { match: (sql: string) => sql.includes("from messages"), rows: [] },
          agentArms,
          graphOfTextFixed,
        ]),
        request,
      ),
    ).toBe(false);
  });

  it("agentless fixed-text flows yield because producer would enroll", async () => {
    expect(
      await shouldYieldTurnToCallback(
        pool([pointerQualifies, conversationFree, withoutLive, inboundYesterday, nobodyArms, graphOfTextFixed]),
        request,
      ),
    ).toBe(true);
  });

  it("unarmed AI flows do not yield because producer blocks enrollment", async () => {
    expect(
      await shouldYieldTurnToCallback(
        pool([pointerQualifies, conversationFree, withoutLive, inboundYesterday, nobodyArms, graphThatRequestsAi]),
        request,
      ),
    ).toBe(false);
  });

  it("producer enrolled for THIS message: yields despite live enrollment", async () => {
    const enrolledByThis = {
      match: (sql: string) => sql.includes("enrolled_by_inbound_after_silence"),
      rows: [{ "?column?": 1 }],
    };
    const liveThisReturn = {
      match: (sql: string) => sql.includes("waiting_reply"),
      rows: [{ pointer_id: POINTER }],
    };
    expect(
      await shouldYieldTurnToCallback(
        pool([pointerQualifies, conversationFree, enrolledByThis, liveThisReturn, inboundYesterday, nobodyArms, graphOfTextFixed]),
        request,
      ),
    ).toBe(true);

    expect(
      await shouldYieldTurnToCallback(
        pool([pointerQualifies, conversationFree, liveThisReturn, inboundYesterday, nobodyArms, graphOfTextFixed]),
        request,
      ),
    ).toBe(false);
  });

  it("return enrollment claimed after this message represents its voice", async () => {


    const live = (pointer_id: string, originated_after: boolean) => ({
      match: (sql: string) => sql.includes("waiting_reply"),
      rows: [{ pointer_id, nasceu_depois: originated_after }],
    });
    const base = [pointerQualifies, conversationFree, inboundYesterday, nobodyArms, graphOfTextFixed];
    expect(await shouldYieldTurnToCallback(pool([live(POINTER, true), ...base]), request)).toBe(true);

    expect(await shouldYieldTurnToCallback(pool([live(POINTER, false), ...base]), request)).toBe(false);
    expect(await shouldYieldTurnToCallback(pool([live("outro", true), ...base]), request)).toBe(false);
  });

  it("another live enrollment does not yield when trigger would not enroll", async () => {
    expect(
      await shouldYieldTurnToCallback(
        pool([
          pointerQualifies,
          conversationFree,
          { match: (sql: string) => sql.includes("waiting_reply"), rows: [{ pointer_id: "outro" }] },
          inboundYesterday,
          agentArms,
          graphOfTextFixed,
        ]),
        request,
      ),
    ).toBe(false);
  });
});

describe("agent drain calls skip", () => {
  it("drain.ts imports deveCederTurnoAoRetorno", () => {
    const source = readFileSync(
      path.join(process.cwd(), "lib/agent-engine/edge/crm/drain.ts"),
      "utf8",
    );
    expect(source).toContain("shouldYieldTurnToCallback");
  });
});
