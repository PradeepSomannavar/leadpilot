import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";



const argsOfRunBeforeSend = vi.hoisted(() => ({ values: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({
  runBeforeSend: vi.fn(async (args: Record<string, unknown>) => {
    argsOfRunBeforeSend.values.push(args);
    return { status: "sent", outcome: { kind: "sent" }, trace: [] };
  }),
  loadChannelKnobs: vi.fn(),
  loadPacingState: vi.fn(),
  recordSend: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), activeOrganizationWithoutGate: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { GET as getRetention } from "@/app/api/v1/conversations/[id]/retention/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";


function customer(byTable: Record<string, unknown>) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    from: (table: string) => {
      const answer = { data: byTable[table] ?? null, error: null };
      const chain: unknown = new Proxy(
        {},
        {
          get: (target, key) =>
            key === "then"
              ? (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok)
              : key === "maybeSingle"
                ? async () => answer
                : () => chain,
        },
      );
      return chain;
    },
  } as never;
}

async function retentionsLocal(tables: Record<string, unknown>) {
  vi.mocked(createClient).mockResolvedValue(
    customer({
      conversations: { id: "c", contact_id: "k", channel_session_id: CHANNEL },
      channel_knobs: null,
      organizations: { timezone: "America/Sao_Paulo" },
      ...tables,
    }),
  );
  const response = await getRetention(new NextRequest("http://localhost/api/v1/conversations/c/retention"), {
    params: Promise.resolve({ id: "c" }),
  });
  const body = (await response.json()) as {
    data: { retentions: Array<{ vetoed_code: string }>; context: { window_start_hour: number; window_end_hour: number } };
  };
  return body.data;
}


const WINDOWS = {
  channel_knobs: {
    window_start_hour: 7,
    window_end_hour: 22,
    resposta_start_hour: 0,
    resposta_end_hour: 24,
    allow_sunday: true,
    timezone: "America/Sao_Paulo",
  },
  organizations: { timezone: "America/Sao_Paulo" },
};

describe("retention: 'open now' uses the RESPONSE window", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(loadAuthUser).mockResolvedValue({ idioma: "pt-BR" } as never);
    vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG, org_status: "active" } as never);
  });

  it("response retained by outside_window disappears when the RESPONSE window is open (3h)", async () => {


    vi.useFakeTimers({ now: new Date("2026-09-20T06:00:00Z"), toFake: ["Date"] });
    const { retentions: r } = await retentionsLocal({
      ...WINDOWS,
      before_send_traces: [{ vetoed_code: "outside_window", created_at: "2026-09-20T06:00:00Z" }],
      messages: null,
    });


    expect(r).toEqual([]);
  });

  it("response retained by outside_window STAYS when the RESPONSE window has closed, even with the trigger window open", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-20T14:00:00Z"), toFake: ["Date"] });
    const { retentions: r } = await retentionsLocal({
      channel_knobs: {
        window_start_hour: 7,
        window_end_hour: 22,
        resposta_start_hour: 0,
        resposta_end_hour: 6,
        allow_sunday: true,
        timezone: "America/Sao_Paulo",
      },
      organizations: { timezone: "America/Sao_Paulo" },
      before_send_traces: [{ vetoed_code: "outside_window", created_at: "2026-09-20T14:00:00Z" }],
      messages: null,
    });
    expect(r.map((t) => t.vetoed_code)).toEqual(["outside_window"]);
  });
});

describe("retention: the type of submission decides which window is evaluated", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(loadAuthUser).mockResolvedValue({ idioma: "pt-BR" } as never);
    vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG, org_status: "active" } as never);
  });

  it("Trigger held at 3am is NOT resolved by the RESPONSE window open", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-20T06:00:00Z"), toFake: ["Date"] });
    const { retentions: r, context } = await retentionsLocal({
      ...WINDOWS,
      before_send_traces: [
        {
          vetoed_code: "outside_window",
          created_at: "2026-09-20T06:00:00Z",
          tipo_envio: "disparo",
        },
      ],
      messages: null,
    });
    expect(r.map((t) => t.vetoed_code)).toEqual(["outside_window"]);

    expect(context.window_start_hour).toBe(7);
    expect(context.window_end_hour).toBe(22);
  });

  it("trigger disappears when the TRIGGER window opens, even with the response window closed", async () => {


    vi.useFakeTimers({ now: new Date("2026-09-20T14:00:00Z"), toFake: ["Date"] });
    const { retentions: r } = await retentionsLocal({
      channel_knobs: {
        window_start_hour: 7,
        window_end_hour: 22,
        resposta_start_hour: 0,
        resposta_end_hour: 6,
        allow_sunday: true,
        timezone: "America/Sao_Paulo",
      },
      organizations: { timezone: "America/Sao_Paulo" },
      before_send_traces: [
        {
          vetoed_code: "outside_window",
          created_at: "2026-09-20T14:00:00Z",
          tipo_envio: "disparo",
        },
      ],
      messages: null,
    });
    expect(r).toEqual([]);
  });

  it("legacy trace (null send_type) continues to count as RESPONSE", async () => {

    vi.useFakeTimers({ now: new Date("2026-09-20T06:00:00Z"), toFake: ["Date"] });
    const { retentions: r, context } = await retentionsLocal({
      ...WINDOWS,
      before_send_traces: [
        {
          vetoed_code: "outside_window",
          created_at: "2026-09-20T06:00:00Z",
          tipo_envio: null,
        },
      ],
      messages: null,
    });
    expect(r).toEqual([]);
    expect(context.window_start_hour).toBe(0);
    expect(context.window_end_hour).toBe(24);
  });
});

vi.mock("@/lib/escalation/disponibilidade", () => ({
  customerServiceExpectation: vi.fn(async () => ({ quem: null, frase: "" })),
}));
vi.mock("@/lib/escalation/aviso-ao-lead", () => ({
  noticeText: vi.fn((reason: unknown, who: unknown, id: string, idioma?: string | null) =>
    idioma === "es" ? "Aviso em espanhol" : "Uma pessoa irá te atender.",
  ),
}));

import { notifyLeadOfEscalation } from "@/lib/agent-engine/agent/aviso-de-escalacao";

const poolSimple = {
  query: async () => ({ rows: [] }),
} as never;

describe("escalation notice: sends as a RESPONSE when the person who requested it wrote", () => {
  it("passes `resposta: true` to runBeforeSend", async () => {
    const before = argsOfRunBeforeSend.values.length;
    await notifyLeadOfEscalation(
      poolSimple,
      {
        tenantId: ORG,
        leadId: "33333333-3333-4333-8333-333333333333",
        conversationId: "44444444-4444-4444-8444-444444444444",
        channelSessionId: CHANNEL,
        jobId: "job",
      },
      {
        motivo: "pediu_humano",
        channel: {} as never,
        optedOutThisTurn: false,
        now: new Date("2026-09-20T06:00:00Z"),
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      },
    );
    const newValue = argsOfRunBeforeSend.values.slice(before);
    expect(newValue).toHaveLength(1);
    expect(newValue[0]?.resposta).toBe(true);
  });
});

vi.mock("@/lib/agent-engine/edge/crm/send-ledger", () => ({
  reconcileAcceptedSend: vi.fn(async () => false),
}));
vi.mock("@/lib/ai/replies/delivery", () => ({
  assertApprovedReplyPg: vi.fn(async () => ({
    contact_id: "33333333-3333-4333-8333-333333333333",
    conversation_id: "44444444-4444-4444-8444-444444444444",
    channel_session_id: CHANNEL,
    draft_id: "55555555-5555-4555-8555-555555555555",
    body: "Respondi a sua mensagem.",
    agent_id: "66666666-6666-4666-8666-666666666666",
  })),
  assertApprovedReplyReceiptPg: vi.fn(async () => undefined),
}));
vi.mock("@/lib/customer-service/fronteira-server", () => ({
  withServiceJob: vi.fn(async (db: unknown, job: unknown, action: () => Promise<unknown>) => action()),
}));
vi.mock("@/lib/channels/runtime", () => ({
  createRuntimeSendChannel: vi.fn(() => ({ send: vi.fn() })),
}));
vi.mock("@/lib/agent-engine/queue/claim", () => ({
  claimOfJob: vi.fn(() => ({ worker_id: "w", acquired_at: new Date() })),
}));
vi.mock("@/lib/agent-engine/guardrails/lgpd/legal-basis", () => ({
  deriveLgpdFromContact: vi.fn(() => ({})),
}));

import { createApprovedReplyHandler } from "@/lib/agent-engine/agent/approved-reply";

const poolOfApproved = {
  query: async () => ({
    rows: [{ source: null, consent: null, is_anonymized: false, daily_message_limit: null }],
  }),
} as never;

describe("approved response: sends the received message as a RESPONSE", () => {
  it("passes `resposta: true` to runBeforeSend", async () => {
    const before = argsOfRunBeforeSend.values.length;
    const handle = createApprovedReplyHandler({
      crmCfg: {} as never,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      sleep: async () => undefined,
    });
    await handle(
      {
        kind: "approved_reply",
        id: "job",
        organization_id: ORG,
        contact_id: "33333333-3333-4333-8333-333333333333",
        locked_by: "worker-1",
        claim_acquired_at: new Date("2026-09-20T05:59:00Z"),
        payload: {},
      } as never,
      poolOfApproved,
    );
    const newValue = argsOfRunBeforeSend.values.slice(before);
    expect(newValue).toHaveLength(1);
    expect(newValue[0]?.resposta).toBe(true);
  });
});