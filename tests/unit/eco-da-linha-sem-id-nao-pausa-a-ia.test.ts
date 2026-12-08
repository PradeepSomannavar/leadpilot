import { describe, expect, it, vi } from "vitest";

const logs: Array<{ nivel: string; mensagem: string }> = [];
vi.mock("@/lib/logger", () => ({
  logger: {
    info: (message: string) => {
      logs.push({ nivel: "info", mensagem: message });
    },
    warn: (message: string) => {
      logs.push({ nivel: "warn", mensagem: message });
    },
    error: (message: string) => {
      logs.push({ nivel: "error", mensagem: message });
    },
    debug: () => {},
  },
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));



const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  AI_GATEWAY_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_BASE_URL: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/channels/health", () => ({ synchronizeConnectionHealth: vi.fn(async () => {}) }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

const ORG = "org-1";
const CONVERSATION = "conversa-1";
const TEXT = "Consigo te colocar amanhã às 15h. Fica bom?";

const BARE = "3EB0C824A1B2C3D4E5F607";

interface Row {
  id: string;
  organization_id: string;
  conversation_id: string;
  external_id: string | null;
  direction: string;
  status: string;
  sent_via: string;
  body: string | null;
  type: string;
  created_at: string;
  updated_at: string;
  [k: string]: unknown;
}

type Filter = [string, unknown, "eq" | "in" | "neq" | "is" | "gte"];

function database(rows: Row[]) {
  const messages: Row[] = rows.map((l) => ({ ...l }));
  const conversation: Record<string, unknown> = { id: CONVERSATION, organization_id: ORG, bot_silenced_until: null };
  const updatesOfConversation: Array<Record<string, unknown>> = [];

  const home = (m: Row, filters: Filter[]) =>
    filters.every(([column, value, op]) => {
      if (op === "in") return (value as unknown[]).includes(m[column]);
      if (op === "neq") return m[column] !== value;
      if (op === "is") return value === null ? m[column] === null : m[column] === value;
      if (op === "gte") return String(m[column]) >= String(value);
      return m[column] === value;
    });

  const queryOfMessages = (action: "select" | "delete") => {
    const filters: Filter[] = [];
    const q: Record<string, unknown> = {
      eq: (c: string, v: unknown) => {
        filters.push([c, v, "eq"]);
        return q;
      },
      in: (c: string, v: unknown[]) => {
        filters.push([c, v, "in"]);
        return q;
      },
      neq: (c: string, v: unknown) => {
        filters.push([c, v, "neq"]);
        return q;
      },
      is: (c: string, v: unknown) => {
        filters.push([c, v, "is"]);
        return q;
      },
      gte: (c: string, v: unknown) => {
        filters.push([c, v, "gte"]);
        return q;
      },
      order: () => q,
      limit: () => q,
      async maybeSingle() {
        if (action === "delete") return { data: null, error: null };
        const found = messages.find((m) => home(m, filters));
        return { data: found ? { id: found.id, body: found.body, type: found.type } : null, error: null };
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

  const table = (name: string) => {
    if (name === "messages") {
      return {
        select: () => queryOfMessages("select"),
        delete: () => queryOfMessages("delete"),
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            async maybeSingle() {
              const externo = (row.external_id ?? null) as string | null;

              const duplicada =
                externo !== null &&
                messages.some(
                  (m) =>
                    m.organization_id === row.organization_id && m.external_id !== null && m.external_id === externo,
                );
              if (duplicada) {
                return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
              }
              const newValue = { id: `eco-${messages.length + 1}`, ...row } as Row;
              messages.push(newValue);
              return { data: { id: newValue.id }, error: null };
            },
          }),
        }),
        update: () => {
          const enc: Record<string, unknown> = { error: null };
          enc.eq = () => enc;
          enc.in = () => enc;
          enc.maybeSingle = async () => ({ data: null, error: null });
          enc.then = (ok: (v: unknown) => unknown) => Promise.resolve(ok({ data: null, error: null }));
          return enc;
        },
      };
    }

    if (name === "conversations") {
      return {
        select: (cols?: string) => {
          const q: Record<string, unknown> = {
            eq: () => q,
            in: () => q,
            is: () => q,
            limit: () => q,
            async maybeSingle() {


              return (cols ?? "").includes("bot_silenced_until")
                ? { data: { bot_silenced_until: conversation.bot_silenced_until }, error: null }
                : { data: null, error: null };
            },
            then: (ok: (v: unknown) => unknown) => Promise.resolve(ok({ data: null, error: null })),
          };
          return q;
        },
        update: (patch: Record<string, unknown>) => {
          updatesOfConversation.push(patch);
          Object.assign(conversation, patch);
          const enc: Record<string, unknown> = { error: null };
          enc.eq = () => enc;
          enc.in = () => enc;


          enc.select = () => enc;
          enc.then = (ok: (v: unknown) => unknown) =>
            Promise.resolve(ok({ data: [{ id: "conversa-1" }], error: null }));
          return enc;
        },
      };
    }

    const empty = (): { data: unknown; error: null } =>
      name === "crm_leads" ? { data: { id: "lead-1" }, error: null } : { data: null, error: null };
    const generic: Record<string, unknown> = {
      eq: () => generic,
      in: () => generic,
      neq: () => generic,
      is: () => generic,
      gte: () => generic,
      limit: () => generic,
      order: () => generic,
      maybeSingle: async () => empty(),
      single: async () => ({ data: null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(ok(empty())),
    };
    return {
      select: () => generic,
      update: () => generic,
      insert: () => ({ ...generic, select: () => generic }),
      delete: () => generic,
      upsert: () => generic,
    };
  };

  const admin = {
    from: (name: string) => table(name),
    rpc: async (fn: string) => {
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: CONVERSATION, error: null };
      if (fn === "fn_mark_conversation_message") return { data: null, error: null };
      return { data: null, error: null };
    },
  };

  return { admin, messages, conversa: conversation, atualizacoesDaConversa: updatesOfConversation };
}

const SESSION = { id: "sessao-1", organization_id: ORG };
const envelope = (p: WahaPayload): WahaEnvelope => ({ event: "message.any", session: "default", payload: p });


const echo = (body: string): WahaPayload => ({
  id: `true_10200698331209@lid_${BARE}`,
  from: "10200698331209@lid",
  fromMe: true,
  body,
  type: "chat",
  timestamp: Math.floor(Date.now() / 1000),
});


const sendThatCameWithoutId = (over: Partial<Row> = {}): Row => ({
  id: "envio-da-ia",
  organization_id: ORG,
  conversation_id: CONVERSATION,
  external_id: null,
  direction: "outbound",
  status: "sent",
  sent_via: "ai",
  body: TEXT,
  type: "chat",
  created_at: new Date(Date.now() - 4_000).toISOString(),


  updated_at: new Date(Date.now() - 4_000).toISOString(),
  ...over,
});

const loggedInPause = () => logs.some((l) => l.mensagem.includes("IA pausada"));
const wroteSilence = (us: Array<Record<string, unknown>>) =>
  us.some((u) => "bot_silenced_until" in u);

describe("#3138 — echo of line that left without channel id", () => {
  it("⭐ OURS line `sent` without id + echo with the SAME text: AI is NOT paused", async () => {
    const { admin, conversa: conversation, atualizacoesDaConversa: updatesOfConversation } = database([sendThatCameWithoutId()]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-3138-1");

    expect(
      conversation.bot_silenced_until,
      "o eco do nosso próprio envio pausou a IA — a linha que SAIU ficou `sent` sem o id e a régua da janela recusou o status `sent`",
    ).toBeNull();
    expect(wroteSilence(updatesOfConversation), "houve escrita de `bot_silenced_until`").toBe(false);
    expect(loggedInPause(), "saiu o log `[atendimento-manual] IA pausada — pessoa respondeu pelo canal`").toBe(false);
  });

  it("CONTROL: same line, DIFFERENT text (typing on device) STILL pause", async () => {
    const { admin, conversa: conversation, atualizacoesDaConversa: updatesOfConversation } = database([sendThatCameWithoutId()]);

    await dispatchWahaEvent(
      admin as never,
      SESSION as never,
      envelope(echo("oi, aqui é o Rafael falando do meu celular")),
      "req-3138-2",
    );

    expect(
      conversation.bot_silenced_until,
      "o atendente respondeu pelo celular e a IA continuou solta — é o #371 de volta",
    ).not.toBeNull();
    expect(wroteSilence(updatesOfConversation)).toBe(true);
    expect(loggedInPause(), "a pausa tem de deixar o rastro no log").toBe(true);
    expect(
      logs.some((l) => l.mensagem.includes("lead nao criado a partir do celular")),
      "o desfecho do relato some sem o log do funil",
    ).toBe(true);
  });

  it("CONTROL: without any lines from us, cell phone message keeps pausing", async () => {
    const { admin, conversa: conversation } = database([]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-3138-3");

    expect(
      conversation.bot_silenced_until,
      "sem linha nossa não há eco possível: toda mensagem `fromMe` é digitação humana",
    ).not.toBeNull();
  });

  it("ID ratchet: the OUR line already with the channel ID does not pause and does not duplicate", async () => {
    const { admin, conversa: conversation, messages } = database([sendThatCameWithoutId({ external_id: BARE })]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-3138-4");

    expect(conversation.bot_silenced_until, "a IA foi pausada por ter falado").toBeNull();
    expect(messages, "a frase do nosso envio apareceu duas vezes").toHaveLength(1);
  });

  it("the echo continues to be RECORDED: the fix stops the pause, never the insert (#108)", async () => {
    const { admin, messages } = database([sendThatCameWithoutId()]);

    await dispatchWahaEvent(admin as never, SESSION as never, envelope(echo(TEXT)), "req-3138-5");

    expect(
      messages.length,
      "o gate pulou o INSERT — perder mensagem do celular é o #108",
    ).toBe(2);
  });
});
