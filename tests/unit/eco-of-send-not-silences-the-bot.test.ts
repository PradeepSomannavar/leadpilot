import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";
import { SILENCE_DURATION_MS } from "@/lib/escalation/customer-service-manual";

interface Row {
  id: string;
  organization_id: string;
  conversation_id?: string;
  external_id: string | null;
  direction?: string;
  status?: string;
  body?: string | null;
  sent_via?: string;
  sent_at?: string | null;
  type?: string;
  [k: string]: unknown;
}

function database(preexistentes: Array<Partial<Row>> = []) {
  const messages: Row[] = preexistentes.map((m, i) => ({
    id: `pre-${i + 1}`,
    organization_id: "org-1",
    conversation_id: "conversa-1",
    external_id: null,
    ...m,
  }));
  const conversation: Record<string, unknown> = {
    id: "conversa-1",
    organization_id: "org-1",
    bot_silenced_until: null,
  };

  const queryMessages = () => {
    let org: string | null = null;
    let external: string[] = [];
    const filters: Array<[string, unknown]> = [];

    const different: Array<[string, unknown]> = [];
    const filtersOfTime: Array<[string, string]> = [];
    const inTime = (m: Row) => filtersOfTime.every(([c, v]) => String(m[c] ?? "") >= v);
    const q: Record<string, unknown> = {
      neq(column: string, value: unknown) {
        different.push([column, value]);
        return q;
      },
      eq(column: string, value: unknown) {
        if (column === "organization_id") org = value as string;
        else filters.push([column, value]);
        return q;
      },
      in(column: string, values: string[]) {
        if (column === "external_id") external = values;
        else filters.push([column, values]);
        return q;
      },
      is(column: string, value: unknown) {
        filters.push([column, value]);
        return q;
      },
      gte(column: string, value: string) {


        filtersOfTime.push([column, value]);
        return q;
      },
      order: () => q,
      limit: () => q,
      async maybeSingle() {
        const found = messages.find(
          (m) =>
            m.organization_id === org &&
            m.external_id !== null &&
            external.includes(m.external_id) &&
            filters.every(([c, v]) => (Array.isArray(v) ? v.includes(m[c]) : m[c] === v)) &&
            different.every(([c, v]) => m[c] !== v),
        );
        return { data: found ? { id: found.id } : null, error: null };
      },
      then(ok: (v: unknown) => unknown) {
        const matched = messages.filter(
          (m) =>
            (org === null || m.organization_id === org) &&
            filters.every(([c, v]) => (Array.isArray(v) ? v.includes(m[c]) : m[c] === v)) &&
            (external.length === 0 || (m.external_id !== null && external.includes(m.external_id))) &&
            different.every(([c, v]) => m[c] !== v) &&
            inTime(m),
        );
        return Promise.resolve(ok({ data: matched, error: null }));
      },
    };
    return q;
  };

  const queryConversation = () => {
    const q: Record<string, unknown> = {
      eq: () => q,
      async maybeSingle() {
        return { data: { bot_silenced_until: conversation.bot_silenced_until }, error: null };
      },
    };
    return q;
  };

  const table = (name: string) => ({
    select: () => (name === "conversations" ? queryConversation() : queryMessages()),
    insert: (row: Record<string, unknown>) => ({
      select: () => ({
        async maybeSingle() {
          if (name !== "messages") return { data: { id: "x" }, error: null };
          const externo = row.external_id as string | null;
          if (
            externo !== null &&
            messages.some((m) => m.organization_id === row.organization_id && m.external_id === externo)
          ) {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
          const newValue = { id: `msg-${messages.length + 1}`, ...row } as Row;
          messages.push(newValue);
          return { data: { id: newValue.id }, error: null };
        },
      }),
    }),
    update: (patch: Record<string, unknown>) => {
      if (name === "conversations") Object.assign(conversation, patch);
      const enc: Record<string, unknown> = { error: null };
      enc.eq = () => enc;
      enc.in = () => enc;
      return enc;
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

  return { admin, messages, conversa: conversation };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };
const TEXT = "Thiago, consigo te colocar amanhã às 15h. Fica bom?";

const envelope = (p: WahaPayload): WahaEnvelope => ({
  event: "message.any",
  session: "default",
  payload: p,
});


const echo = (body: string): WahaPayload => ({
  id: "true_10200698331209@lid_3EB0C767D097E9ECA6B1",
  from: "10200698331209@lid",
  fromMe: true,
  body,
  timestamp: 1_760_000_000,
});


const inVoo = (over: Partial<Row> = {}): Partial<Row> => ({
  conversation_id: "conversa-1",
  external_id: null,
  direction: "outbound",
  status: "queued",
  sent_via: "ai",
  body: TEXT,
  type: "chat",
  sent_at: new Date().toISOString(),
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  ...over,
});

describe("echo of the sending itself — the AI does not remain silent because it has spoken", () => {
  it("⭐ AI sending in flight + echo with the SAME text: the bot is NOT silenced", async () => {
    const { admin, conversa: conversation } = database([inVoo()]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-1");

    expect(
      conversation.bot_silenced_until,
      "a IA se calou por três horas por ter falado — e a tela mostra 'Automático pausado', um estado legítimo que ninguém investiga",
    ).toBeNull();
  });

  it("⭐ POSITIVE CONTROL: Real typing on cell phone STILL silences", async () => {


    const { admin, conversa: conversation } = database([inVoo()]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope(echo("oi, aqui é o Rafael falando do meu celular")),
      "req-2",
    );

    expect(
      conversation.bot_silenced_until,
      "o atendente respondeu pelo celular e a IA continuou solta — é o defeito do #371 de volta",
    ).not.toBeNull();

    expect(conversation.bot_silenced_until, "voltou a calar a IA para sempre").not.toBe("infinity");
    const until = new Date(String(conversation.bot_silenced_until)).getTime();
    expect(Number.isFinite(until), "bot_silenced_until tem de ser um instante real").toBe(true);
    expect(until).toBeLessThanOrEqual(Date.now() + SILENCE_DURATION_MS);
  });

  it("CONTROL 2: without sending in flight, any cell phone message is silenced", async () => {


    const { admin, conversa: conversation } = database([]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-3");

    expect(conversation.bot_silenced_until).not.toBeNull();
  });

  it("CONTROL 3: sending in flight with DIFFERENT text does not protect the echo", async () => {
    const { admin, conversa: conversation } = database([inVoo({ body: "outra coisa completamente" })]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-4");

    expect(conversation.bot_silenced_until).not.toBeNull();
  });

  it("sending COMPOSER is also protected — not the privilege of AI", async () => {
    const { admin, conversa: conversation } = database([inVoo({ sent_via: "user" })]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-5");

    expect(conversation.bot_silenced_until).toBeNull();
  });

  it("sending the INTEGRATION (token) is also protected — the new value entered the filter", async () => {
    const { admin, conversa: conversation } = database([inVoo({ sent_via: "system" })]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-5b");

    expect(
      conversation.bot_silenced_until,
      "a linha gravada pela integração não foi reconhecida como envio nosso: o eco do próprio envio calou a IA",
    ).toBeNull();
  });

  it("⭐ the line continues to be RECORDED — the gate stops the silence, never the insert", async () => {
    const { admin, messages } = database([inVoo()]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-6");

    expect(
      messages.length,
      "o gate pulou o INSERT — isso reabre o #108, em que uma mensagem legítima do celular sumiu",
    ).toBe(2);
  });

  it("permanent silence (formal handoff) is not played", async () => {
    const { admin, conversa: conversation } = database([inVoo({ body: "digitei no celular" })]);
    conversation.bot_silenced_until = "infinity";

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo("digitei no celular")), "req-7");

    expect(conversation.bot_silenced_until, "encurtou um handoff formal").toBe("infinity");
  });
});

describe("echo of automation sending — recognized as ours (#652)", () => {
  it("⭐ sending the AUTOMATION in flight + echo with the SAME text: the bot is NOT paused", async () => {
    const { admin, conversa: conversation } = database([inVoo({ sent_via: "automation" })]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-652-1");

    expect(
      conversation.bot_silenced_until,
      "a regra mandou uma mensagem e a IA ficou pausada por causa do eco dela mesma",
    ).toBeNull();
  });

  it("sending the automation already CONFIRMED does not become a second line in the conversation", async () => {
    const { admin, messages } = database([
      inVoo({ sent_via: "automation", external_id: echo(TEXT).id, status: "sent" }),
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-652-2");

    expect(
      messages.length,
      "a frase da automação apareceu duas vezes na conversa",
    ).toBe(1);
  });

  it("the automation echo continues RECORDING the line — the gate stops the silence, never the insert", async () => {
    const { admin, messages } = database([inVoo({ sent_via: "automation" })]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-652-3");

    expect(messages.length).toBe(2);
  });
});


describe("echo of signed send — name line does not hide echo (#2066)", () => {
  it("⭐ sending the AI in flight + echo with the AI signature: the bot is NOT paused", async () => {
    const { admin, conversa: conversation } = database([inVoo()]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope(echo(`*Assistente Virtual*\n${TEXT}`)),
      "req-2066-1",
    );

    expect(
      conversation.bot_silenced_until,
      "a IA assinou a própria resposta e o eco dela calou a IA — a linha do nome escondeu o eco",
    ).toBeNull();
  });

  it("⭐ sending the attendant in flight + echo with his name: the bot is NOT paused", async () => {
    const { admin, conversa: conversation } = database([inVoo({ sent_via: "user" })]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope(echo(`*Carlos Gaban*\n${TEXT}`)),
      "req-2066-2",
    );

    expect(conversation.bot_silenced_until).toBeNull();
  });

  it("CONTROL: eco WITHOUT signature continues to marry for equality as always", async () => {
    const { admin, conversa: conversation } = database([inVoo()]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-2066-3");

    expect(conversation.bot_silenced_until).toBeNull();
  });

  it("CONTROL: name line + text DIFFERENT from sending in flight still silent", async () => {


    const { admin, conversa: conversation } = database([inVoo()]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope(echo("*Carlos Gaban*\noi, respondi pelo celular")),
      "req-2066-4",
    );

    expect(conversation.bot_silenced_until).not.toBeNull();
  });
});


describe("forward echo — old line requeued", () => {
  const twoHoursBehind = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

  it("⭐ line created 2h ago and resent now: echo DOES NOT pause the AI", async () => {
    const { admin, conversa: conversation } = database([
      inVoo({ sent_via: "user", created_at: twoHoursBehind, sent_at: twoHoursBehind }),
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-reenvio-1");

    expect(
      conversation.bot_silenced_until,
      "o eco do próprio reenvio foi lido como resposta pelo celular e pausou a IA",
    ).toBeNull();
  });

  it("CONTROL: line stopped for 2 hours, with no one touching it, not used as an alibi", async () => {
    const { admin, conversa: conversation } = database([
      inVoo({ sent_via: "user", created_at: twoHoursBehind, updated_at: twoHoursBehind }),
    ]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-reenvio-2");

    expect(conversation.bot_silenced_until).not.toBeNull();
  });
});
