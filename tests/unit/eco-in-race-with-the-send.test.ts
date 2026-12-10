import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface Row {
  id: string;
  organization_id: string;
  conversation_id?: string;
  external_id: string | null;
  direction?: string;
  status?: string;
  body?: string | null;
  sent_via?: string;
  [k: string]: unknown;
}

const BARE = "3EB06FABDB312F95A4EB7B";
const TEXT = "Olá, Luciano! Somos da RODAÊ bikes elétricas. Teria interesse?\n1. Sim\n2. Não";

type Race = "nenhuma" | "envio-confirma-no-insert-do-eco" | "envio-confirma-depois-do-insert-do-eco";

function database(race: Race) {
  const send: Row = {
    id: "envio-campanha",
    organization_id: "org-1",
    conversation_id: "conversa-1",
    external_id: null,
    direction: "outbound",
    status: "queued",
    sent_via: "automation",
    body: TEXT,
    type: "chat",
  };
  const messages: Row[] = [send];
  let echoInserido = false;
  let sendConfirmed = false;

  const confirmSend = () => {
    sendConfirmed = true;
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i]?.sent_via === "external_device") messages.splice(i, 1);
    Object.assign(send, { external_id: BARE, status: "sent" });
  };
  const conversation: Record<string, unknown> = { id: "conversa-1", bot_silenced_until: null };

  const home = (m: Row, filters: Array<[string, unknown, "eq" | "in" | "neq" | "is"]>) =>
    filters.every(([c, v, op]) => {
      if (op === "in") return (v as unknown[]).includes(m[c]);
      if (op === "neq") return m[c] !== v;
      return m[c] === v;
    });

  const query = (action: "select" | "delete") => {
    const filters: Array<[string, unknown, "eq" | "in" | "neq" | "is"]> = [];
    const q: Record<string, unknown> = {
      eq(c: string, v: unknown) {
        filters.push([c, v, "eq"]);
        return q;
      },
      in(c: string, v: unknown[]) {
        filters.push([c, v, "in"]);
        return q;
      },
      neq(c: string, v: unknown) {
        filters.push([c, v, "neq"]);
        return q;
      },
      is(c: string, v: unknown) {
        filters.push([c, v, "is"]);
        return q;
      },
      gte: () => q,
      order: () => q,
      limit: () => q,
      async maybeSingle() {
        const found = messages.find((m) => home(m, filters));
        return { data: found ? { id: found.id } : null, error: null };
      },
      then(ok: (v: unknown) => unknown) {
        if (action === "delete") {
          for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m && home(m, filters)) messages.splice(i, 1);
          }
          return Promise.resolve(ok({ error: null }));
        }
        return Promise.resolve(ok({ data: messages.filter((m) => home(m, filters)), error: null }));
      },
    };
    return q;
  };

  const table = (name: string) => ({
    select: () =>
      name === "conversations"
        ? { eq() { return this; }, async maybeSingle() { return { data: { bot_silenced_until: conversation.bot_silenced_until }, error: null }; } }
        : (() => {


            if (name === "messages" && race === "envio-confirma-depois-do-insert-do-eco" && echoInserido && !sendConfirmed) confirmSend();
            return query("select");
          })(),
    delete: () => query("delete"),
    insert: (row: Record<string, unknown>) => ({
      select: () => ({
        async maybeSingle() {
          if (name !== "messages") return { data: { id: "x" }, error: null };

          if (race === "envio-confirma-no-insert-do-eco") confirmSend();
          const newValue = { id: `eco-${messages.length + 1}`, ...row } as Row;

          const duplicada = messages.some(
            (m) => m.external_id !== null && m.organization_id === newValue.organization_id && m.external_id === newValue.external_id,
          );
          if (duplicada) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          messages.push(newValue);
          echoInserido = true;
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
  return { admin, messages, conversa: conversation, envio: send };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };
const envelope = (p: WahaPayload): WahaEnvelope => ({ event: "message.any", session: "default", payload: p });


const echo = (body: string): WahaPayload => ({
  id: `true_5513996919846@c.us_${BARE}`,
  from: "5513996919846@c.us",
  fromMe: true,
  body,
  timestamp: 1_760_000_000,
});

describe("echo that arrives in the middle of sending", () => {
  it("⭐ echo recorded BEFORE sending confirms: re-checking after insertion recognizes the echo and the AI is NOT paused", async () => {
    const { admin, conversa: conversation, messages } = database("envio-confirma-depois-do-insert-do-eco");

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-0");

    expect(conversation.bot_silenced_until, "a IA foi pausada por ter falado — o caso do Luciano").toBeNull();
    expect(messages.map((m) => m.id), "a mensagem da campanha ficou duas vezes na conversa").toEqual(["envio-campanha"]);
  });

  it("DEDUP CONTROL: sending confirms on echo insertion, unique rejects echo and AI is NOT paused", async () => {
    const { admin, conversa: conversation, messages } = database("envio-confirma-no-insert-do-eco");

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-1");

    expect(conversation.bot_silenced_until, "a IA foi pausada por ter falado — o caso do Luciano").toBeNull();
    expect(
      messages.map((m) => m.id),
      "a mensagem da campanha ficou duas vezes na conversa",
    ).toEqual(["envio-campanha"]);
  });

  it("CONTROL: real typing on cell phone (different text, no id of ours) STILL pause", async () => {
    const { admin, conversa: conversation, messages } = database("nenhuma");
    const human: WahaPayload = { ...echo("oi, é o Cristiano respondendo do celular"), id: "true_5513996919846@c.us_AAAABBBBCCCCDDDDEEEE" };

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(human), "req-2");

    expect(conversation.bot_silenced_until, "o atendente respondeu pelo celular e a IA continuou solta").not.toBeNull();
    expect(messages).toHaveLength(2);
  });

  it("CONTROL: OUR id already recorded before the echo — exits through the usual dedup, without inserting", async () => {
    const { admin, conversa: conversation, messages, envio: send } = database("nenhuma");
    Object.assign(send, { external_id: BARE, status: "sent" });

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-3");

    expect(conversation.bot_silenced_until).toBeNull();
    expect(messages).toHaveLength(1);
  });
});
