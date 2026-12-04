import { describe, expect, it, vi } from "vitest";



vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface RowMessage {
  id: string;
  organization_id: string;
  external_id: string | null;
  direction?: string;
  status?: string;
  sent_via?: string;
  body?: string | null;
  [k: string]: unknown;
}

interface Duplo {
  admin: unknown;
  messages: RowMessage[];
}

interface Options {
  carimbaEnvioAntesDoInsert?: string;
}

const ORG = "org-1";
const SESSION = { id: "sessao-1", organization_id: ORG };


const BARE = "2A1B890FB8AA87730CBC";

const COMPOSTO = `true_250302204792918@lid_${BARE}`;

function databaseOfLie(preexistentes: Array<Partial<RowMessage>> = [], options: Options = {}): Duplo {
  const messages: RowMessage[] = preexistentes.map((m, i) => ({
    id: `pre-${i + 1}`,
    organization_id: ORG,
    external_id: null,
    ...m,
  }));

  let raceDone = false;

  const query = () => {
    let org: string | null = null;
    let external: string[] = [];
    const filtersExtras: Array<[string, unknown]> = [];

    const different: Array<[string, unknown]> = [];
    const q = {
      eq(column: string, value: string) {
        if (column === "organization_id") org = value;
        else filtersExtras.push([column, value]);
        return q;
      },
      in(column: string, values: string[]) {
        if (column === "external_id") external = values;
        else filtersExtras.push([column, values]);
        return q;
      },
      neq(column: string, value: unknown) {
        different.push([column, value]);
        return q;
      },
      is(column: string, value: unknown) {
        filtersExtras.push([column, value]);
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
        const matched = messages.filter(
          (m) =>
            (org === null || m.organization_id === org) &&
            filtersExtras.every(([c, v]) => (Array.isArray(v) ? v.includes(m[c]) : (m[c] ?? null) === v)) &&
            different.every(([c, v]) => (m[c] ?? null) !== v),
        );
        return Promise.resolve(ok({ data: matched, error: null }));
      },
      async maybeSingle() {
        const found = messages.find(
          (m) =>
            m.organization_id === org &&
            m.external_id !== null &&
            external.includes(m.external_id) &&
            different.every(([c, v]) => (m[c] ?? null) !== v),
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



          if (options.carimbaEnvioAntesDoInsert && !raceDone) {
            raceDone = true;
            const inVoo = messages.find((m) => m.external_id === null);
            if (inVoo) inVoo.external_id = options.carimbaEnvioAntesDoInsert;
          }

          const externo = row.external_id as string | null;
          const colide =
            externo !== null &&
            messages.some((m) => m.organization_id === row.organization_id && m.external_id === externo);
          if (colide) {
            return {
              data: null,
              error: { code: "23505", message: 'duplicate key value violates "messages_org_external_id_unique"' },
            };
          }
          const newValue = { id: `msg-${messages.length + 1}`, ...row } as RowMessage;
          messages.push(newValue);
          return { data: { id: newValue.id }, error: null };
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
    from: (name: string) => table(name),
    rpc: async (fn: string) => {
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };

  return { admin, messages };
}

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message.any", session: "default", payload };
}


const ECHO: WahaPayload = {
  id: COMPOSTO,
  from: "250302204792918@lid",
  fromMe: true,
  body: "respondi por aqui mesmo",
  timestamp: 1_760_000_000,
};


const SEND_IN_VOO: Partial<RowMessage> = {
  direction: "outbound",
  status: "queued",
  sent_via: "ai",
  body: "respondi por aqui mesmo",
  external_id: null,
};

describe("echo of send itself — same identity string on both tracks", () => {
  it("the check-then-act window: the sending is stamped between SELECT and INSERT and the echo is not born", async () => {
    const { admin, messages } = databaseOfLie([SEND_IN_VOO], { carimbaEnvioAntesDoInsert: BARE });

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(ECHO), "req-1");

    expect(messages, "a mesma frase apareceu duas vezes na conversa — o unique não pegou").toHaveLength(1);
    expect(messages[0]!.external_id, "sobreviveu a linha do envio, com o id que ele carimbou").toBe(BARE);
    expect(
      messages.some((m) => m.external_id === COMPOSTO),
      "o eco gravou a forma composta: ela nunca vai colidir com o BARE do envio",
    ).toBe(false);
  });

  it("echo's INSERT writes the canonical (bare) form, not the raw id that the webhook delivers", async () => {


    const { admin, messages } = databaseOfLie();

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(ECHO), "req-1");

    expect(messages, "o eco legítimo não pode sumir — perder mensagem é pior que duplicar").toHaveLength(1);
    expect(messages[0]!.external_id).toBe(BARE);
    expect(messages[0]!.direction).toBe("outbound");
    expect(messages[0]!.sent_via).toBe("external_device");
  });

  it("control: an echo of ANOTHER message in the same window continues to be inserted", async () => {
    const OTHER = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
    const { admin, messages } = databaseOfLie([SEND_IN_VOO], { carimbaEnvioAntesDoInsert: BARE });

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope({ ...ECHO, id: `true_250302204792918@lid_${OTHER}` }),
      "req-1",
    );

    expect(messages, "dedup largo demais: engoliu uma mensagem que não era eco").toHaveLength(2);
    expect(messages.some((m) => m.external_id === OTHER)).toBe(true);
  });

  it("control: dedup by SELECT continues to be valid when the send has already been committed before the echo", async () => {


    const { admin, messages } = databaseOfLie([{ ...SEND_IN_VOO, external_id: BARE }]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(ECHO), "req-1");

    expect(messages).toHaveLength(1);
    expect(messages[0]!.external_id).toBe(BARE);
  });
});
