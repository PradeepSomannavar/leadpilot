import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const timestamps = vi.hoisted(() => ({
  marcadas: [] as unknown[],
  efeitos: [] as unknown[],
  avisos: [] as Array<[string, unknown]>,
}));

vi.mock("@/lib/channels/mark-conversation", () => ({
  markConversationWithMessage: async (_admin: unknown, args: unknown) => {
    timestamps.marcadas.push(args);
  },
}));

vi.mock("@/lib/channels/post-entry", () => ({
  applyPostInboundEffects: async (_admin: unknown, args: unknown) => {
    timestamps.efeitos.push(args);
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    warn: (messageLocal: string, details?: unknown) => timestamps.avisos.push([messageLocal, details]),
    error: () => {},
    info: () => {},
    debug: () => {},
  },
}));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface RowMessage {
  id: string;
  organization_id: string;
  conversation_id?: string | null;
  contact_id?: string | null;
  external_id: string | null;
  direction?: string;
  type?: string;
  body?: string | null;
  status?: string;
  sent_via?: string;
  metadata?: Record<string, unknown>;
  reply_to_message_id?: string | null;
  [k: string]: unknown;
}

interface Double {
  admin: unknown;
  messages: RowMessage[];
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
}

function byPath(row: Record<string, unknown>, path: string): unknown {
  let current: unknown = row;
  for (const piece of path.split("->")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[piece.replace(/^>/, "")];
  }
  return current;
}

function databaseOfLie(preexistingItems: Array<Partial<RowMessage>> = []): Double {
  const messages: RowMessage[] = preexistingItems.map((m, i) => ({
    id: `pre-${i + 1}`,
    organization_id: "org-1",
    conversation_id: "conversa-1",
    contact_id: "contato-1",
    external_id: null,
    ...m,
  }));
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

  const chainOfFilters = () => {
    const filters: Array<[string, unknown]> = [];
    const differentItems: Array<[string, unknown]> = [];
    let externalItems: string[] | null = null;
    let suffix: string | null = null;

    const match = () =>
      messages.filter(
        (m) =>
          filters.every(([c, v]) => {
            const value = byPath(m as Record<string, unknown>, c);
            return Array.isArray(v) ? v.includes(value) : (value ?? null) === v;
          }) &&
          differentItems.every(([c, v]) => byPath(m as Record<string, unknown>, c) !== v) &&
          (externalItems === null || (m.external_id !== null && externalItems.includes(m.external_id))) &&
          (suffix === null || (typeof m.external_id === "string" && m.external_id.endsWith(suffix))),
      );

    const chain = {
      casam: match,
      eq(column: string, valueLocal: unknown) {
        filters.push([column, valueLocal]);
        return chain;
      },
      is(columnLocal: string, valueLocal2: unknown) {
        filters.push([columnLocal, valueLocal2]);
        return chain;
      },
      neq(columnLocal2: string, valueLocal3: unknown) {
        differentItems.push([columnLocal2, valueLocal3]);
        return chain;
      },
      in(columnLocal3: string, values: string[]) {
        if (columnLocal3 === "external_id") externalItems = values;
        else filters.push([columnLocal3, values]);
        return chain;
      },
      like(columnLocal4: string, defaultLocal: string) {
        if (columnLocal4 === "external_id" && defaultLocal.startsWith("%\\_")) suffix = "_" + defaultLocal.slice(3);
        return chain;
      },
      limit: () => chain,
      gte: () => chain,
      order: () => chain,
      async maybeSingle() {
        return { data: match()[0] ?? null, error: null };
      },
      then(ok: (v: unknown) => unknown) {
        return Promise.resolve(ok({ data: match(), error: null }));
      },
    };
    return chain;
  };

  const table = (name: string) => {
    if (name !== "messages") {
      return {
        select: () => chainOfFilters(),
        insert: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: "x" }, error: null }) }) }),
        update: () => {
          const chainable: { error: null; eq: () => typeof chainable; in: () => typeof chainable } = {
            error: null,
            eq: () => chainable,
            in: () => chainable,
          };
          return chainable;
        },
        delete: () => {
          const chainableLocal: { eq: () => typeof chainableLocal; select: () => Promise<unknown> } = {
            eq: () => chainableLocal,
            select: async () => ({ data: [], error: null }),
          };
          return chainableLocal;
        },
      };
    }
    return {
      select: () => chainOfFilters(),
      insert: (rowLocal: Record<string, unknown>) => ({
        select: () => ({
          async maybeSingle() {
            const external = rowLocal.external_id as string | null;
            const collides =
              external !== null &&
              messages.some((m) => m.organization_id === rowLocal.organization_id && m.external_id === external);
            if (collides) {
              return {
                data: null,
                error: { code: "23505", message: 'duplicate key value violates "messages_org_external_id_unique"' },
              };
            }
            const newLocal = { id: `msg-${messages.length + 1}`, ...rowLocal } as RowMessage;
            messages.push(newLocal);
            return { data: { id: newLocal.id }, error: null };
          },
        }),
      }),
      update: () => {
        const chainableLocal2: { error: null; eq: () => typeof chainableLocal2; in: () => typeof chainableLocal2 } = {
          error: null,
          eq: () => chainableLocal2,
          in: () => chainableLocal2,
        };
        return chainableLocal2;
      },
      delete: () => {
        const chainLocal = chainOfFilters();
        const chainableLocal3 = {
          eq(columnLocal5: string, valueLocal4: unknown) {
            chainLocal.eq(columnLocal5, valueLocal4);
            return chainableLocal3;
          },
          then(ok: (v: unknown) => unknown) {
            const targets = chainLocal.casam();
            for (const rowLocal2 of targets) messages.splice(messages.indexOf(rowLocal2), 1);
            return Promise.resolve(ok({ data: targets.map((l) => ({ id: l.id })), error: null }));
          },
        };
        return chainableLocal3;
      },
    };
  };

  const admin = {
    from: (nameLocal: string) => table(nameLocal),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };

  return { admin, messages, rpcs };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };
const CHAT = "595981000111@c.us";
const TARGET_BARE = "3EB0B1A2C3D4E5F60718293A";
const TARGET_FORMED = `true_${CHAT}_${TARGET_BARE}`;

function reactionLocal(p: Partial<WahaPayload>): WahaEnvelope {
  return {
    event: "message.reaction",
    session: "default",
    payload: {
      from: CHAT,
      fromMe: false,
      timestamp: 1_760_000_200,
      ...p,
    } as WahaPayload,
  };
}

const BUBBLE_OF_AI: Partial<RowMessage> = {
  id: "msg-ia",
  conversation_id: "conversa-1",
  contact_id: "contato-1",
  external_id: TARGET_BARE,
  direction: "outbound",
  body: "era o programa A ou B?",
};

const byExternalId = (messages: RowMessage[], externalId: string) =>
  messages.find((m) => m.external_id === externalId);

function reset() {
  timestamps.marcadas.length = 0;
  timestamps.efeitos.length = 0;
  timestamps.avisos.length = 0;
}

describe("Customer reaction becomes a row LINKED to its target (#2797)", () => {
  it("Saves reaction type with pointer and emoji in metadata.reaction", async () => {
    reset();
    const { admin, messages } = databaseOfLie([BUBBLE_OF_AI]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      reactionLocal({ id: `false_${CHAT}_3EB0REACAO01`, reaction: { text: "👍", messageId: TARGET_FORMED } }),
      "req-1",
    );

    const rowLocal3 = byExternalId(messages, `false_${CHAT}_3EB0REACAO01`);
    expect(rowLocal3, "a reação não virou linha nenhuma").toBeDefined();
    expect(rowLocal3!.type).toBe("reaction");
    expect(rowLocal3!.direction, "quem reagiu é o cliente (fromMe=false)").toBe("inbound");
    expect(rowLocal3!.reply_to_message_id, "a reação entrou solta — é a linha cega da issue").toBe("msg-ia");
    expect(rowLocal3!.metadata?.reaction).toEqual({
      emoji: "👍",
      target_external_id: TARGET_FORMED,
      author: CHAT,
    });
  });

  it("SELLER fromMe reactions save outbound because direction follows fromMe", async () => {
    reset();
    const { admin, messages } = databaseOfLie([BUBBLE_OF_AI]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      reactionLocal({
        id: `true_${CHAT}_3EB0REACAO02`,
        fromMe: true,
        reaction: { text: "🎉", messageId: TARGET_FORMED },
      }),
      "req-1",
    );

    const rowLocal4 = byExternalId(messages, `true_${CHAT}_3EB0REACAO02`);
    expect(rowLocal4, "a reação do vendedor nem entrou").toBeDefined();
    expect(rowLocal4!.direction).toBe("outbound");
    expect(rowLocal4!.reply_to_message_id).toBe("msg-ia");
  });

  it("Full false-prefixed compound target IDs are also found by suffix", async () => {
    reset();
    const { admin, messages } = databaseOfLie([
      { ...BUBBLE_OF_AI, id: "bolha-composta", external_id: `false_${CHAT}_${TARGET_BARE}` },
    ]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      reactionLocal({ id: `false_${CHAT}_3EB0REACAO03`, reaction: { text: "👍", messageId: TARGET_FORMED } }),
      "req-1",
    );

    const rowLocal5 = byExternalId(messages, `false_${CHAT}_3EB0REACAO03`);
    expect(rowLocal5?.reply_to_message_id).toBe("bolha-composta");
  });

  it("Repeated SAME reaction deduplicates by external key into one row", async () => {
    reset();
    const { admin, messages } = databaseOfLie([BUBBLE_OF_AI]);
    const eventLocal = reactionLocal({ id: `false_${CHAT}_3EB0REACAO04`, reaction: { text: "👍", messageId: TARGET_FORMED } });

    await dispatchWahaEvent(admin as never, SESSION as never, eventLocal, "req-1");
    await dispatchWahaEvent(admin as never, SESSION as never, eventLocal, "req-2");

    expect(messages.filter((m) => m.type === "reaction")).toHaveLength(1);
  });
});

describe("Transport subscribes to the gesture; no event list means no delivery (#2797)", () => {
  it("message.reaction belongs to WHATSAPP_HOOK_EVENTS in all THREE composes", () => {
    for (const file of ["docker-compose.prod.yml", "docker-compose.yml", "docker-compose.local.yml"]) {
      const compose = readFileSync(file, "utf8");
      const rowLocal6 = compose.split("\n").find((l) => l.includes("WHATSAPP_HOOK_EVENTS")) ?? "";
      expect(rowLocal6, `${file}: o WAHA nunca entrega a reação: o evento não está na lista`).toContain(
        "message.reaction",
      );
      const remainingItems = [
        "message.any",
        "message.ack",
        "message.edited",
        "message.revoked",
        "session.status",
        "state.change",
      ];
      for (const e of remainingItems) {
        expect(rowLocal6, `${file}: sumiu ${e}`).toContain(e);
      }
    }
  });
});

describe("Targetless reactions discard with logs, never blind rows (#2797)", () => {
  it("Unknown CRM targets create no row and leave countable discard", async () => {
    reset();
    const { admin, messages } = databaseOfLie([BUBBLE_OF_AI]);
    const before = messages.length;

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      reactionLocal({
        id: `false_${CHAT}_3EB0REACAO05`,
        reaction: { text: "👍", messageId: `true_${CHAT}_3EB0F0E1D2C3B4A596877869` },
      }),
      "req-1",
    );

    expect(messages.length, "nasceu linha sem alvo — é a linha cega da issue").toBe(before);
    expect(timestamps.avisos.length, "o descarte não deixou rastro no log").toBeGreaterThan(0);
  });

  it("Missing reaction.messageId discards without rows or crashes", async () => {
    reset();
    const { admin, messages } = databaseOfLie([BUBBLE_OF_AI]);
    const beforeLocal = messages.length;

    await dispatchWahaEvent(admin as never, SESSION as never, reactionLocal({ id: `false_${CHAT}_3EB0REACAO06` }), "req-1");

    expect(messages).toHaveLength(beforeLocal);
  });

  it("message.any repeating reaction payload never saves a blind row", async () => {
    reset();
    const { admin, messages } = databaseOfLie([BUBBLE_OF_AI]);
    const beforeLocal2 = messages.length;

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      {
        event: "message.any",
        session: "default",
        payload: {
          id: `false_${CHAT}_3EB0REACAO07`,
          from: CHAT,
          fromMe: false,
          body: "👍",
          type: "reaction",
          reaction: { text: "👍", messageId: TARGET_FORMED },
        } as WahaPayload,
      },
      "req-1",
    );

    expect(messages.length, "o `message.any` gravou uma reação sem o vínculo").toBe(beforeLocal2);
  });
});

describe("Empty emoji means REMOVED reaction; deletes the SAME author's previous row (#2797)", () => {
  const reactionOf = (authorLocal: string, target: string, id: string): Partial<RowMessage> => ({
    id,
    organization_id: "org-1",
    conversation_id: "conversa-1",
    contact_id: "contato-1",
    type: "reaction",
    direction: "inbound",
    external_id: null,
    reply_to_message_id: target,
    metadata: { reaction: { emoji: "👍", target_external_id: TARGET_FORMED, author: authorLocal } },
  });

  it("Deletes ONLY the same author's row on the same target without inserting", async () => {
    reset();
    const { admin, messages } = databaseOfLie([
      BUBBLE_OF_AI,
      reactionOf(CHAT, "msg-ia", "rea-1"),
      reactionOf("outra-pessoa", "msg-ia", "rea-2"),
      reactionOf(CHAT, "outra-bolha", "rea-3"),
    ]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      reactionLocal({ id: `false_${CHAT}_3EB0REACAO08`, reaction: { text: "", messageId: TARGET_FORMED } }),
      "req-1",
    );

    expect(messages.some((m) => m.id === "rea-1"), "a reação anterior do autor ficou para trás").toBe(false);
    expect(messages.some((m) => m.id === "rea-2"), "apagou a reação de OUTRO autor").toBe(true);
    expect(messages.some((m) => m.id === "rea-3"), "apagou a reação do mesmo autor sobre OUTRO alvo").toBe(true);
    expect(messages.some((m) => m.type === "reaction" && m.id.startsWith("msg-")), "a remoção virou linha nova").toBe(
      false,
    );
  });
});

describe("Reactions do NOT stamp conversations as messages (#2797, part 2)", () => {
  it("Calls neither conversation stamping nor post-entry effects", async () => {
    reset();
    const { admin, messages, rpcs } = databaseOfLie([BUBBLE_OF_AI]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      reactionLocal({ id: `false_${CHAT}_3EB0REACAO09`, reaction: { text: "👍", messageId: TARGET_FORMED } }),
      "req-1",
    );

    expect(messages.some((m) => m.type === "reaction")).toBe(true);
    expect(timestamps.marcadas, "a reação moveu last_message_at/previa/contador").toEqual([]);
    expect(timestamps.efeitos, "a reação passou pela pós-entrada (opt-out, lead, agente)").toEqual([]);
    expect(rpcs.filter((r) => r.fn === "fn_mark_conversation_message")).toEqual([]);
  });

  it("Control: ordinary messages STILL stamp; mock reflects the real path", async () => {
    reset();
    const { admin } = databaseOfLie([BUBBLE_OF_AI]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      {
        event: "message.any",
        session: "default",
        payload: {
          id: `false_${CHAT}_3EB0NORMAL01`,
          from: CHAT,
          fromMe: false,
          body: "quanto custa?",
        } as WahaPayload,
      },
      "req-1",
    );

    expect(timestamps.marcadas, "o carimbo sumiu do caminho normal").toHaveLength(1);
    expect(timestamps.efeitos, "a pós-entrada sumiu do caminho normal").toHaveLength(1);
  });
});
