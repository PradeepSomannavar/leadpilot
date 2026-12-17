import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, parseChatId, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface RowMessage {
  id: string;
  organization_id: string;
  external_id: string | null;
  direction?: string;
  body?: string | null;
  sent_via?: string;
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

  const query = () => {
    let org: string | null = null;
    let externalItems: string[] = [];
    const filtersExtras: Array<[string, unknown]> = [];
    const differentItems: Array<[string, unknown]> = [];
    const q = {
      neq(column: string, value: unknown) {
        differentItems.push([column, value]);
        return q;
      },
      eq(columnLocal: string, valueLocal: string) {
        if (columnLocal === "organization_id") org = valueLocal;
        else filtersExtras.push([columnLocal, valueLocal]);
        return q;
      },
      in(columnLocal2: string, values: string[]) {
        if (columnLocal2 === "external_id") externalItems = values;
        else filtersExtras.push([columnLocal2, values]);
        return q;
      },
      is(columnLocal3: string, valueLocal2: unknown) {
        filtersExtras.push([columnLocal3, valueLocal2]);
        return q;
      },
      gte() {
        return q;
      },
      order() {
        return q;
      },
      then(ok: (v: unknown) => unknown) {
        const matchedItems = messages.filter(
          (m) =>
            (org === null || m.organization_id === org) &&
            filtersExtras.every(([c, v]) => (Array.isArray(v) ? v.includes(m[c]) : (m[c] ?? null) === v)) &&
            differentItems.every(([c, v]) => m[c] !== v),
        );
        return Promise.resolve(ok({ data: matchedItems, error: null }));
      },
      limit() {
        return q;
      },
      async maybeSingle() {
        const found = messages.find(
          (m) =>
            m.organization_id === org &&
            m.external_id !== null &&
            externalItems.includes(m.external_id) &&
            differentItems.every(([c, v]) => m[c] !== v),
        );
        return { data: found ? { id: found.id } : null, error: null };
      },
    };
    return q;
  };

  const table = (name: string) => ({
    select: () => query(),
    insert: (row: Record<string, unknown>) => ({
      select: () => ({
        async maybeSingle() {
          if (name !== "messages") return { data: { id: "x" }, error: null };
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

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message.any", session: "default", payload };
}

const MOBILE_NOWEB: WahaPayload = {
  id: "true_250302204792918@lid_2A1B890FB8AA87730CBC",
  from: "250302204792918@lid",
  fromMe: true,
  body: "respondi por aqui mesmo",
  timestamp: 1_760_000_000,
};

describe("Message typed on the owner's phone (fromMe)", () => {
  it("NOWEB without to stores the message outbound", async () => {
    const { admin, messages, rpcs } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(MOBILE_NOWEB), "req-1");

    expect(messages, "a mensagem do celular sumiu — o webhook devolveu 200 e nada foi gravado").toHaveLength(1);
    expect(messages[0]!.external_id).toBe("2A1B890FB8AA87730CBC");
    expect(messages[0]!.direction).toBe("outbound");
    expect(messages[0]!.body).toBe("respondi por aqui mesmo");
    expect(messages[0]!.sent_via).toBe("external_device");

    const contact = rpcs.find((c) => c.fn === "fn_upsert_wa_contact");
    expect(contact!.args.p_chat_id).toBe("250302204792918@lid");
    expect(contact!.args.p_lid).toBe("250302204792918");
  });

  it("Control: the SAME payload WITH to always worked; only to absence differs", async () => {
    const { admin, messages } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ ...MOBILE_NOWEB, to: "250302204792918@lid" }),
      "req-1",
    );

    expect(messages).toHaveLength(1);
  });

  it("Silent discard occurred because empty chatId was classified as group", async () => {
    expect(parseChatId("")).toEqual({ kind: "unknown", phone: null, lid: null });
  });

  it("fromMe pushName belongs to the OPERATOR, never the contact", async () => {
    const { admin, rpcs } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ ...MOBILE_NOWEB, _data: { pushName: "connectsmartphones" } }),
      "req-1",
    );

    const contactLocal = rpcs.find((c) => c.fn === "fn_upsert_wa_contact");
    expect(contactLocal, "o contato do cliente nem foi criado").toBeDefined();
    expect(contactLocal!.args.p_notify, "outbound batizou o cliente com o nome do operador").toBeNull();
  });
});

describe("Controls — cases that must remain discarded", () => {
  it("Groups stay outside CRM even when chat comes from ID", async () => {
    const { admin, messages } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        id: "true_120363000000000000@g.us_2A1B890FB8AA87730CBC",
        from: "120363000000000000@g.us",
        fromMe: true,
        body: "mensagem no grupo",
      }),
      "req-1",
    );

    expect(messages, "grupo não faz binding CRM").toHaveLength(0);
  });

  it("Four-segment WAHA group IDs never create contacts", async () => {
    const { admin, messages, rpcs } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({
        id: "true_11111111111@g.us_4CC5EDD64BC22EBA6D639F2AF571346C_9999@lid",
        from: "11111111111@g.us",
        fromMe: true,
        body: "mensagem de grupo com participant no id",
      }),
      "req-1",
    );

    expect(messages).toHaveLength(0);
    expect(rpcs.some((c) => c.fn === "fn_upsert_wa_contact"), "criou contato a partir do id de grupo").toBe(false);
  });

  it("Events without body or media remain discarded", async () => {
    const { admin, messages } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, envelope({ ...MOBILE_NOWEB, body: undefined }), "req-1");

    expect(messages).toHaveLength(0);
  });

  it("IDs without embedded chat or to never invent contacts from garbage", async () => {
    const { admin, messages, rpcs } = databaseOfLie();

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ id: "true_naoehchat_2A1B890", fromMe: true, body: "oi" }),
      "req-1",
    );

    expect(messages).toHaveLength(0);
    expect(rpcs.some((c) => c.fn === "fn_upsert_wa_contact")).toBe(false);
  });
});

describe("Own-send echo", () => {
  it("An existing bare-ID row does not become a second message", async () => {
    const { admin, messages } = databaseOfLie([
      { organization_id: "org-1", external_id: "2A1B890FB8AA87730CBC", direction: "outbound", body: "respondi por aqui mesmo" },
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(MOBILE_NOWEB), "req-1");

    expect(messages, "a mesma frase apareceu duas vezes na conversa").toHaveLength(1);
    expect(messages[0]!.external_id).toBe("2A1B890FB8AA87730CBC");
  });

  it("Control: a DIFFERENT message in the same chat still arrives", async () => {
    const { admin, messages } = databaseOfLie([
      { organization_id: "org-1", external_id: "OUTRAMENSAGEM111", direction: "outbound" },
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(MOBILE_NOWEB), "req-1");

    expect(messages).toHaveLength(2);
  });

  it("KNOWN WINDOW: queued sends without external_id still duplicate on echo", async () => {
    const { admin, messages } = databaseOfLie([
      { organization_id: "org-1", external_id: null, direction: "outbound", body: "respondi por aqui mesmo" },
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(MOBILE_NOWEB), "req-1");

    expect(messages, "se virou 1, a janela foi fechada — atualize este caso").toHaveLength(2);
  });

  it("Deduplication is organization-scoped; another tenant's echo does not block mine", async () => {
    // Service role bypassa RLS: sem o filtro explícito de organization_id, uma
    // linha de OUTRO tenant com o mesmo id faria a mensagem desta org sumir.
    const { admin, messages } = databaseOfLie([
      { organization_id: "org-2", external_id: "2A1B890FB8AA87730CBC", direction: "outbound" },
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(MOBILE_NOWEB), "req-1");

    expect(messages, "vazamento entre tenants: o dedup olhou fora da organização").toHaveLength(2);
  });
});

describe("Three chat candidates in priority order", () => {
  const WEBJS: WahaPayload = {
    id: "true_5511999999999@c.us_3EB0ABCDEF",
    from: "5599888888888@c.us",
    to: "5511999999999@c.us",
    fromMe: true,
    body: "resposta pelo WhatsApp Web",
  };

  it("to wins when present and identifies the recipient", async () => {
    const { admin, rpcs } = databaseOfLie();
    await dispatchWahaEvent(admin as never, SESSION as never, envelope(WEBJS), "req-1");
    expect(rpcs.find((c) => c.fn === "fn_upsert_wa_contact")!.args.p_chat_id).toBe("5511999999999@c.us");
  });

  it("Without to, compound ID overrides from even if from names another number", async () => {
    const { admin, rpcs } = databaseOfLie();
    await dispatchWahaEvent(admin as never, SESSION as never, envelope({ ...WEBJS, to: undefined }), "req-1");
    const chat = rpcs.find((c) => c.fn === "fn_upsert_wa_contact")!.args.p_chat_id;
    expect(chat).toBe("5511999999999@c.us");
    expect(chat).not.toBe("5599888888888@c.us");
  });

  it("Without to or embedded chat, from BECOMES the contact, including WEBJS", async () => {
    const { admin, rpcs } = databaseOfLie();
    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ id: "3EB0ABCDEF", from: "5599888888888@c.us", fromMe: true, body: "oi" }),
      "req-1",
    );
    expect(rpcs.find((c) => c.fn === "fn_upsert_wa_contact")!.args.p_chat_id).toBe("5599888888888@c.us");
  });
});
