import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface RowMessage {
  id: string;
  organization_id: string;
  conversation_id?: string | null;
  external_id: string | null;
  direction?: string;
  body?: string | null;
  sent_via?: string;
  status?: string;
  metadata?: Record<string, unknown>;
  reply_to_message_id?: string | null;
  [k: string]: unknown;
}

interface Double {
  admin: unknown;
  messages: RowMessage[];
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
}

function databaseOfLie(preexistingItems: Array<Partial<RowMessage>> = []): Double {
  const messages: RowMessage[] = preexistingItems.map((m, i) => ({
    id: `pre-${i + 1}`,
    organization_id: "org-1",
    external_id: null,
    ...m,
  }));
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

  const query = (name: string) => {
    const filters: Array<[string, unknown]> = [];
    const differentItems: Array<[string, unknown]> = [];
    let suffix: string | null = null;
    let externalItems: string[] | null = null;

    const match = () => {
      if (name !== "messages") return [];
      return messages.filter(
        (m) =>
          filters.every(([c, v]) => (Array.isArray(v) ? v.includes(m[c]) : (m[c] ?? null) === v)) &&
          differentItems.every(([c, v]) => m[c] !== v) &&
          (externalItems === null || (m.external_id !== null && externalItems.includes(m.external_id))) &&
          (suffix === null || (typeof m.external_id === "string" && m.external_id.endsWith(suffix))),
      );
    };

    const q = {
      eq(column: string, value: unknown) {
        filters.push([column, value]);
        return q;
      },
      in(columnLocal: string, values: string[]) {
        if (columnLocal === "external_id") externalItems = values;
        else filters.push([columnLocal, values]);
        return q;
      },
      is(columnLocal2: string, valueLocal: unknown) {
        filters.push([columnLocal2, valueLocal]);
        return q;
      },
      neq(columnLocal3: string, valueLocal2: unknown) {
        differentItems.push([columnLocal3, valueLocal2]);
        return q;
      },
      like(columnLocal4: string, defaultLocal: string) {
        if (columnLocal4 === "external_id" && defaultLocal.startsWith("%\\_")) suffix = "_" + defaultLocal.slice(3);
        return q;
      },
      gte() {
        return q;
      },
      order() {
        return q;
      },
      limit() {
        return q;
      },
      then(ok: (v: unknown) => unknown) {
        return Promise.resolve(ok({ data: match(), error: null }));
      },
      async maybeSingle() {
        return { data: match()[0] ?? null, error: null };
      },
    };
    return q;
  };

  const table = (nameLocal: string) => ({
    select: () => query(nameLocal),
    insert: (row: Record<string, unknown>) => ({
      select: () => ({
        async maybeSingle() {
          if (nameLocal !== "messages") return { data: { id: "x" }, error: null };
          const external = row.external_id as string | null;
          const collides =
            external !== null &&
            messages.some((m) => m.organization_id === row.organization_id && m.external_id === external);
          if (collides) {
            return {
              data: null,
              error: { code: "23505", message: 'duplicate key value violates "messages_org_external_id_unique"' },
            };
          }
          const newLocal = { id: `msg-${messages.length + 1}`, ...row } as RowMessage;
          messages.push(newLocal);
          return { data: { id: newLocal.id }, error: null };
        },
      }),
    }),
    update: () => {
      const chainable: { error: null; eq: () => typeof chainable; in: () => typeof chainable } = {
        error: null,
        eq: () => chainable,
        in: () => chainable,
      };
      return chainable;
    },
  });

  const admin = {
    from: (nameLocal2: string) => table(nameLocal2),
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

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message.any", session: "default", payload };
}

const CHAT = "595981000111@c.us";
const BUBBLE_OF_AI = "3EB0B1A2C3D4E5F60718293A";
const OLD_OF_CUSTOMER = "3EB0C9D8E7F605142332415A";
const CUSTOMER_BEFORE = "3EB0D4C3B2A1908070605040";
const NOT_EXISTS = "3EB0F0E1D2C3B4A596877869";
const NEW_OF_MOBILE = "3EB0A1B2C3D4E5F60718293B";

const RECEIVED_QUOTING_AI: WahaPayload = {
  id: `false_${CHAT}_3EB0RESPOSTA1`,
  from: CHAT,
  fromMe: false,
  body: "explica melhor isso aqui",
  timestamp: 1_760_000_000,
  replyTo: { id: `true_${CHAT}_${BUBBLE_OF_AI}`, body: "era o programa A ou B?" },
};

const ROW_OF_AI: Partial<RowMessage> = {
  id: "msg-ia",
  conversation_id: "conversa-1",
  external_id: BUBBLE_OF_AI,
  direction: "outbound",
  body: "era o programa A ou B?",
};

const quotedStored = (messages: RowMessage[], externalId: string) =>
  messages.find((m) => m.external_id === externalId);

describe("Customer quotes become row pointers (issue #2474)", () => {
  it("Replying to an AI bubble saves reply_to_message_id without copying text", async () => {
    const { admin, messages } = databaseOfLie([ROW_OF_AI]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(RECEIVED_QUOTING_AI), "req-1");

    const rowLocal = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal, "a mensagem do cliente nem entrou").toBeDefined();
    expect(rowLocal!.reply_to_message_id, "a bolha entra solta no inbox — é o defeito medido").toBe("msg-ia");
    expect(Object.keys(rowLocal!.metadata ?? {})).not.toContain("reply_to_body");
  });

  it("Finds legacy compound true-prefixed quoted IDs too", async () => {
    const { admin, messages } = databaseOfLie([
      { ...ROW_OF_AI, external_id: `true_${CHAT}_${BUBBLE_OF_AI}` },
    ]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ ...RECEIVED_QUOTING_AI, replyTo: { id: BUBBLE_OF_AI, body: "era o programa A ou B?" } }),
      "req-1",
    );

    const rowLocal2 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal2!.reply_to_message_id).toBe("msg-ia");
  });

  it("Customer-owned quotes using alternate chat format match the bare-ID suffix", async () => {
    const { admin, messages } = databaseOfLie([
      {
        id: "msg-cliente",
        conversation_id: "conversa-1",
        external_id: `false_${CHAT}_${OLD_OF_CUSTOMER}`,
        direction: "inbound",
        body: "quanto custa?",
      },
    ]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        ...RECEIVED_QUOTING_AI,
        replyTo: { id: `false_250302204792918@lid_${OLD_OF_CUSTOMER}`, body: "quanto custa?" },
      }),
      "req-1",
    );

    const rowLocal3 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal3!.reply_to_message_id, "a citada do cliente ficou sem o fio").toBe("msg-cliente");
  });

  it("Without replyTo, raw contextInfo stanzaId resolves", async () => {
    const { admin, messages } = databaseOfLie([ROW_OF_AI]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        ...RECEIVED_QUOTING_AI,
        replyTo: undefined,
        _data: {
          message: {
            extendedTextMessage: {
              contextInfo: {
                stanzaId: `true_${CHAT}_${BUBBLE_OF_AI}`,
                quotedMessage: { conversation: "era o programa A ou B?" },
              },
            },
          },
        },
      }),
      "req-1",
    );

    const rowLocal4 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal4!.reply_to_message_id, "o `stanzaId` não foi lido").toBe("msg-ia");
  });

  it("Quotes outside CRM retain replyTo text in metadata.reply_to_body", async () => {
    const { admin, messages } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        ...RECEIVED_QUOTING_AI,
        replyTo: { id: `true_${CHAT}_${NOT_EXISTS}`, body: "texto que só existia no aparelho" },
      }),
      "req-1",
    );

    const rowLocal5 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal5!.reply_to_message_id).toBeNull();
    expect(rowLocal5!.metadata?.reply_to_body).toBe("texto que só existia no aparelho");
  });

  it("Quotes outside CRM without replyTo text use quotedMessage", async () => {
    const { admin, messages } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        ...RECEIVED_QUOTING_AI,
        replyTo: undefined,
        _data: {
          message: {
            extendedTextMessage: {
              contextInfo: {
                stanzaId: `false_${CHAT}_${NOT_EXISTS}`,
                quotedMessage: { extendedTextMessage: { text: "citação rica sem linha no CRM" } },
              },
            },
          },
        },
      }),
      "req-1",
    );

    const rowLocal6 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal6!.reply_to_message_id).toBeNull();
    expect(rowLocal6!.metadata?.reply_to_body).toBe("citação rica sem linha no CRM");
  });
});

describe("Quotes NEVER cross conversations because leakage is worse than the defect", () => {
  const withText = { ...RECEIVED_QUOTING_AI, replyTo: { id: `true_${CHAT}_${BUBBLE_OF_AI}`, body: "era o programa A ou B?" } };

  it("Another conversation's quote does not link and retains fallback text", async () => {
    const { admin, messages } = databaseOfLie([{ ...ROW_OF_AI, conversation_id: "conversa-OUTRA" }]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(withText), "req-1");

    const rowLocal7 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal7!.reply_to_message_id, "vinculou mensagem de outra conversa").toBeNull();
    expect(rowLocal7!.metadata?.reply_to_body).toBe("era o programa A ou B?");
  });

  it("Another organization's quote does not link despite service-role RLS bypass", async () => {
    const { admin, messages } = databaseOfLie([{ ...ROW_OF_AI, organization_id: "org-2" }]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(withText), "req-1");

    const rowLocal8 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal8!.reply_to_message_id, "vazou citação entre tenants").toBeNull();
    expect(rowLocal8!.metadata?.reply_to_body).toBe("era o programa A ou B?");
  });
});

describe("Owner-typed mobile messages can also quote", () => {
  it("Mobile replies save the pointer", async () => {
    const { admin, messages } = databaseOfLie([
      {
        id: "msg-cliente",
        conversation_id: "conversa-1",
        external_id: `false_${CHAT}_${CUSTOMER_BEFORE}`,
        direction: "inbound",
        body: "quanto custa?",
      },
    ]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        id: `true_${CHAT}_${NEW_OF_MOBILE}`,
        from: CHAT,
        fromMe: true,
        body: "já te respondo por aqui",
        timestamp: 1_760_000_100,
        replyTo: { id: `false_${CHAT}_${CUSTOMER_BEFORE}`, body: "quanto custa?" },
      }),
      "req-1",
    );

    const rowLocal9 = quotedStored(messages, NEW_OF_MOBILE);
    expect(rowLocal9, "a mensagem do celular nem entrou").toBeDefined();
    expect(rowLocal9!.direction).toBe("outbound");
    expect(rowLocal9!.reply_to_message_id, "resposta do celular entrou solta no fio").toBe("msg-cliente");
  });
});

describe("Control — no quote changes nothing", () => {
  it("Without replyTo, messages retain null pointer and omit reply_to_body", async () => {
    const { admin, messages } = databaseOfLie([ROW_OF_AI]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ ...RECEIVED_QUOTING_AI, replyTo: undefined, _data: undefined }),
      "req-1",
    );

    const rowLocal10 = quotedStored(messages, RECEIVED_QUOTING_AI.id!);
    expect(rowLocal10).toBeDefined();
    expect(rowLocal10!.reply_to_message_id).toBeNull();
    expect(Object.keys(rowLocal10!.metadata ?? {})).not.toContain("reply_to_body");
  });
});
