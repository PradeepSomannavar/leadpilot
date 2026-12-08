import { beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/health", () => ({ synchronizeConnectionHealth: vi.fn(async () => {}) }));

const deleteMessage = vi.fn(async () => {});
vi.mock("@/lib/waha/client", () => ({ getWahaClient: () => ({ deleteMessage }) }));

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { dispatchWahaEvent } from "@/lib/waha/ingest";

const ORG = "org-1";
const SESSION = {
  id: "sess-1",
  organization_id: ORG,
  waha_session_name: "default",
  is_warmup_complete: true,
  warmup_started_at: null,
};

interface Capture {
  conversationUpdates: Array<Record<string, unknown>>;
  insertedMessages: Array<Record<string, unknown>>;
  rpcs: Array<{ fn: string; args: unknown }>;
}


const contactUpdates: Array<Record<string, unknown>> = [];

interface AgentFalse {
  id: string;
  aceita?: boolean;
  pausado?: boolean;
}

function makeAdmin(
  cap: Capture,
  opts: {
    jaRegistrada?: boolean;
    aceitaComandos?: boolean;

    agentes?: AgentFalse[];

    agenteDaConversa?: string | null;

    devolucaoFalha?: boolean;
  } = {},
) {
  contactUpdates.length = 0;
  const agents = (opts.agentes ?? [{ id: "ag-1", aceita: opts.aceitaComandos === true }]).map((a) => ({
    id: a.id,
    config: { aceita_comandos_celular: a.aceita === true },
    kind: "mcp_agent",
    is_active: true,
    paused_at: a.pausado ? "2026-09-24T12:00:00Z" : null,
    published_version_id: `v-${a.id}`,
    archived_at: null,
    priority: 0,
    created_at: "2026-09-01T00:00:00Z",
  }));
  const table = (name: string) => {
    let mode: "select" | "insert" | "update" = "select";
    let columns = "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (c?: string) => {
        columns = c ?? "";
        return chain;
      },
      insert: (row: Record<string, unknown>) => {
        mode = "insert";
        if (name === "messages") cap.insertedMessages.push(row);
        return chain;
      },
      update: (p: Record<string, unknown>) => {
        mode = "update";
        if (name === "conversations") cap.conversationUpdates.push(p);
        if (name === "contacts") contactUpdates.push(p);
        return chain;
      },
      eq: () => chain,
      neq: () => chain,
      in: () => chain,
      is: () => chain,
      gte: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => {
        if (name === "messages" && mode === "select") {
          return Promise.resolve({
            data: opts.jaRegistrada ? { id: "eco" } : null,
            error: null,
          });
        }
        if (name === "messages" && mode === "insert") {
          return Promise.resolve({ data: { id: "msg-nova" }, error: null });
        }
        if (name === "conversations" && mode === "update") {

          return Promise.resolve({ data: { id: "conv-1" }, error: null });
        }
        if (name === "contacts" && mode === "update") {


          return Promise.resolve({ data: { id: "contact-1" }, error: null });
        }
        if (name === "conversations" && mode === "select" && opts.devolucaoFalha && columns.includes("assigned_to_user_id")) {
          return Promise.resolve({ data: null, error: { message: "conexão caiu" } });
        }
        if (name === "conversations" && mode === "select") {
          return Promise.resolve({
            data: {
              bot_silenced_until: null,
              channel_session_id: null,
              active_ai_agent_id: opts.agenteDaConversa ?? null,
            },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },

      then: (r: (v: unknown) => unknown) =>
        Promise.resolve(
          name === "ai_agents" && mode === "select" ? { data: agents, error: null } : { data: null, error: null },
        ).then(r),
    };
    return chain;
  };
  return {
    from: (n: string) => table(n),
    rpc: (fn: string, args?: unknown) => {
      cap.rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return Promise.resolve({ data: "contact-1", error: null });
      if (fn === "fn_upsert_wa_conversation")
        return Promise.resolve({ data: "conv-1", error: null });
      if (fn === "fn_conversation_assign")
        return Promise.resolve({ data: [{ id: "conv-1" }], error: null });

      return Promise.resolve({ data: null, error: null });
    },
  } as never;
}

const command = (body: string) => ({
  event: "message.any",
  payload: {
    id: `true_5511999999999@c.us_${body.replace(/\W/g, "")}${Date.now()}`,
    fromMe: true,
    to: "5511999999999@c.us",
    body,
    type: "text",
    timestamp: Math.floor(Date.now() / 1000),
  },
});

beforeEach(() => vi.clearAllMocks());

describe("C-075 · cell phone command controls the automatic", () => {
  it("#off → LONG pause and record the message", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, { aceitaComandos: true }), SESSION, command("#off"), "req-off");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause).toBeDefined();
    expect(pause!.bot_silenced_until).toBe("infinity");
    expect(String(pause!.last_handoff_reason)).toMatch(/#off/i);

    expect(cap.insertedMessages).toHaveLength(1);

    expect(cap.rpcs.some((r) => r.fn === "fn_conversation_assign")).toBe(false);
  });

  it("#on → returns service to the AI (clears the locks), without pausing", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, { aceitaComandos: true }), SESSION, command("#on"), "req-on");


    expect(cap.insertedMessages).toHaveLength(1);

    expect(cap.rpcs.some((r) => r.fn === "emit_event")).toBe(true);

    expect(cap.conversationUpdates.some((u) => u.bot_silenced_until === "infinity")).toBe(false);
  });

  it("NORMAL cell phone message keeps pausing (with deadline, as before)", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap), SESSION, command("Oi, já te respondo"), "req-n");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause).toBeDefined();
    expect(pause!.bot_silenced_until).not.toBe("infinity");
    expect(String(pause!.last_handoff_reason)).toMatch(/manual/i);
  });

  it("text with #on/#off in the MIDDLE of the sentence is NOT a command (pause like a normal message)", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap), SESSION, command("vou dar um #off agora"), "req-meio");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause).toBeDefined();
    expect(String(pause!.last_handoff_reason)).toMatch(/manual/i);
    expect(cap.rpcs.some((r) => r.fn === "emit_event")).toBe(false);
  });

  it("echo of the sending itself with body '#off' DOES NOT pause or return", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(
      makeAdmin(cap, { jaRegistrada: true }),
      SESSION,
      command("#off"),
      "req-eco",
    );
    expect(cap.conversationUpdates.some((u) => u.last_handoff_reason !== undefined)).toBe(false);
    expect(cap.rpcs.some((r) => r.fn === "emit_event")).toBe(false);
  });
});

describe("C-076 · the command is only valid if the agent accepts it (UI config)", () => {
  const audited = () =>
    vi.mocked(audit).mock.calls.map((c) => (c[0] as { metadata?: Record<string, unknown> }).metadata ?? {});

  it("OFF: '#off' is regular text — pause WITH DEADLINE, no revoke, no command in the wake", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap), SESSION, command("#off"), "req-off-igual");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause!.bot_silenced_until).not.toBe("infinity");
    expect(Number.isFinite(new Date(String(pause!.bot_silenced_until)).getTime())).toBe(true);
    expect(deleteMessage).not.toHaveBeenCalled();
    expect(cap.insertedMessages[0]!.metadata).toEqual({ raw_type: "text", fromMe: true });
    expect(audited().some((m) => "control_command" in m)).toBe(false);
  });

  it("ON: '#off' silences DURABLE, revokes the command and leaves a trail in the audit", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, { aceitaComandos: true }), SESSION, command("#off"), "req-off-ligado");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause!.bot_silenced_until).toBe("infinity");
    expect(String(pause!.last_handoff_reason)).toMatch(/#off/);
    expect(deleteMessage).toHaveBeenCalledTimes(1);
    expect(audited().some((m) => m.control_command === "off")).toBe(true);
  });

  it("ON: '#on' reconnects (returns to the agent) and revokes the command", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, { aceitaComandos: true }), SESSION, command("#on"), "req-on-ligado");

    expect(cap.rpcs.some((r) => r.fn === "emit_event")).toBe(true);
    expect(cap.conversationUpdates.some((u) => u.bot_silenced_until === null)).toBe(true);
    expect(cap.conversationUpdates.some((u) => u.bot_silenced_until === "infinity")).toBe(false);
    expect(deleteMessage).toHaveBeenCalledTimes(1);

    expect(contactUpdates.some((u) => "is_blocked" in u)).toBe(false);
  });

  it("ON: '#on' that was NOT returned remains in the chat (does not revoke) and leaves a log", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(
      makeAdmin(cap, { aceitaComandos: true, devolucaoFalha: true }),
      SESSION,
      command("#on"),
      "req-on-falhou",
    );

    expect(cap.conversationUpdates.some((u) => u.bot_silenced_until === null)).toBe(false);
    expect(deleteMessage).not.toHaveBeenCalled();
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      expect.stringContaining("#on do celular nao devolveu"),
      expect.objectContaining({ erro: "conversation_not_found" }),
    );
  });

  it("ON: NORMAL response from the cell phone DURABLE pause (the #on is what turns it back on)", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap, { aceitaComandos: true }), SESSION, command("Oi, já te respondo"), "req-n-ligado");

    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause!.bot_silenced_until).toBe("infinity");
    expect(String(pause!.last_handoff_reason)).toMatch(/manual/i);
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("the switch belongs to the CONVERSA agent: connected to the neighbor is not valid here", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(
      makeAdmin(cap, {
        agentes: [
          { id: "ag-ligado", aceita: true },
          { id: "ag-desta-conversa", aceita: false },
        ],
        agenteDaConversa: "ag-desta-conversa",
      }),
      SESSION,
      command("#off"),
      "req-vizinho",
    );
    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause!.bot_silenced_until).not.toBe("infinity");
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("PAUSED agent does not answer — his switch is not valid", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(
      makeAdmin(cap, { agentes: [{ id: "ag-1", aceita: true, pausado: true }] }),
      SESSION,
      command("#on"),
      "req-pausado",
    );
    expect(cap.rpcs.some((r) => r.fn === "emit_event")).toBe(false);
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("OFF (default): '#off' DOES NOT pause on command — just the normal pause of the message", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap), SESSION, command("#off"), "req-off-desligado");


    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause).toBeDefined();
    expect(String(pause!.last_handoff_reason)).toMatch(/manual/i);
    expect(String(pause!.last_handoff_reason)).not.toMatch(/#off/i);
  });

  it("OFF (default): '#on' does NOT return service to the AI", async () => {
    const cap: Capture = { conversationUpdates: [], insertedMessages: [], rpcs: [] };
    await dispatchWahaEvent(makeAdmin(cap), SESSION, command("#on"), "req-on-desligado");


    expect(cap.rpcs.some((r) => r.fn === "emit_event")).toBe(false);
    const pause = cap.conversationUpdates.find((u) => u.last_handoff_reason !== undefined);
    expect(pause).toBeDefined();
    expect(String(pause!.last_handoff_reason)).toMatch(/manual/i);
  });
});
