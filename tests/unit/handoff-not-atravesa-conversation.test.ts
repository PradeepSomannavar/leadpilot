import type pg from "pg";
import { describe, expect, it } from "vitest";

import { isLeadInHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";

interface ConversationOfTest {
  id: string;
  /** 'open' | 'ai_handling' | 'pending' | 'claimed' | 'closed' | 'archived' */
  status: string;

  silenciadaAte: string | null;
}

interface ContactOfTest {
  force_human: boolean;
  ai_opt_out: boolean;
  conversas: ConversationOfTest[];
}

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";

const CONVERSATION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const CONVERSATION_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";


const NOW = new Date("2026-11-06T12:00:00.000Z");

const silenceAlive = (value: string | null): boolean => {
  if (value === null) return false;
  if (value === "infinity") return true;
  return new Date(value).getTime() > NOW.getTime();
};

function poolOfStores(contact: ContactOfTest) {
  const queries: { sql: string; params: unknown[] }[] = [];

  const db = {
    query: async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });

      const deletesTerminais =
        sql.includes("status not in (") &&
        CONVERSATION_TERMINAL_STATUSES.every((s) => sql.includes(`'${s}'`));
      const escopada = /v\.id = \$3/.test(sql);
      const conversationId = params[2] ?? null;

      if (contact.force_human || contact.ai_opt_out) {
        return { rows: [{ handoff: true }] };
      }

      const caladas = contact.conversas.filter((c) => {
        if (escopada && c.id !== conversationId) return false;
        if (
          deletesTerminais &&
          (CONVERSATION_TERMINAL_STATUSES as readonly string[]).includes(c.status)
        ) {
          return false;
        }
        return silenceAlive(c.silenciadaAte);
      });

      return { rows: [{ handoff: caladas.length > 0 }] };
    },
  } as unknown as pg.Pool;

  return { db, consultas: queries };
}

const contactLimpo = (conversations: ConversationOfTest[]): ContactOfTest => ({
  force_human: false,
  ai_opt_out: false,
  conversas: conversations,
});

describe("#4146 — isLeadInHandoff by conversation", () => {
  it("A filed with infinite silence DOES NOT silence conversation B (new number)", async () => {
    const { db, consultas: queries } = poolOfStores(
      contactLimpo([
        { id: CONVERSATION, status: "archived", silenciadaAte: "infinity" },
        { id: CONVERSATION_B, status: "open", silenciadaAte: null },
      ]),
    );

    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION_B })).resolves.toBe(
      false,
    );


    expect(queries).toHaveLength(1);
    expect(queries[0]!.params).toEqual([ORG, CONTACT, CONVERSATION_B]);
  });

  it("human still attending A: silence is HER — true in A, false in B", async () => {
    const { db } = poolOfStores(
      contactLimpo([
        { id: CONVERSATION, status: "pending", silenciadaAte: "infinity" },
        { id: CONVERSATION_B, status: "open", silenciadaAte: null },
      ]),
    );

    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION })).resolves.toBe(
      true,
    );
    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION_B })).resolves.toBe(
      false,
    );
  });

  it("claimed with 5 min silence of the response on the screen continues to silence the conversation itself", async () => {
    const { db } = poolOfStores(
      contactLimpo([
        {
          id: CONVERSATION,
          status: "claimed",
          silenciadaAte: "2026-11-06T12:05:00.000Z",
        },
        { id: CONVERSATION_B, status: "open", silenciadaAte: null },
      ]),
    );

    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION })).resolves.toBe(
      true,
    );
    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION_B })).resolves.toBe(
      false,
    );
  });

  it("force_human from CONTACT follows GLOBAL — shuts up B even without any silence", async () => {
    const { db } = poolOfStores({
      force_human: true,
      ai_opt_out: false,
      conversas: [
        { id: CONVERSATION, status: "archived", silenciadaAte: "infinity" },
        { id: CONVERSATION_B, status: "open", silenciadaAte: null },
      ],
    });

    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION_B })).resolves.toBe(
      true,
    );
  });

  it("ai_opt_out of CONTACT is also global", async () => {
    const { db } = poolOfStores({
      force_human: false,
      ai_opt_out: true,
      conversas: [{ id: CONVERSATION_B, status: "open", silenciadaAte: null }],
    });

    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION_B })).resolves.toBe(
      true,
    );
  });

  it("without informed conversation, the old contract remains: living silence of any conversation VIVA counts", async () => {


    const { db, consultas: queries } = poolOfStores(
      contactLimpo([
        { id: CONVERSATION, status: "pending", silenciadaAte: "infinity" },
        { id: CONVERSATION_B, status: "open", silenciadaAte: null },
      ]),
    );

    await expect(isLeadInHandoff(db, ORG, CONTACT)).resolves.toBe(true);

    expect(queries[0]!.params).toEqual([ORG, CONTACT]);
    expect(queries[0]!.sql).not.toContain("v.id = $3");
  });

  it("without informed conversation, the SAME terminal status exclusion applies", async () => {
    const { db } = poolOfStores(
      contactLimpo([{ id: CONVERSATION, status: "closed", silenciadaAte: "infinity" }]),
    );

    await expect(isLeadInHandoff(db, ORG, CONTACT)).resolves.toBe(false);
  });

  it("silence won continues to be won, in any conversation", async () => {
    const { db } = poolOfStores(
      contactLimpo([{ id: CONVERSATION, status: "open", silenciadaAte: "2026-11-06T11:59:00.000Z" }]),
    );

    await expect(isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION })).resolves.toBe(
      false,
    );
  });

  it("the query derives the terminal statuses from CONVERSATION_TERMINAL_STATUSES", async () => {
    expect([...CONVERSATION_TERMINAL_STATUSES]).toEqual(["closed", "archived"]);

    const { db, consultas: queries } = poolOfStores(contactLimpo([]));
    await isLeadInHandoff(db, ORG, CONTACT, { conversationId: CONVERSATION_B });

    const sql = queries[0]!.sql;
    expect(sql).toContain("status not in (");
    for (const status of CONVERSATION_TERMINAL_STATUSES) {
      expect(sql).toContain(`'${status}'`);
    }
    expect(sql).toContain("bot_silenced_until > now()");
    expect(sql).toContain("v.id = $3");
  });
});
