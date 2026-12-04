import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EntradaDeMensagem } from "@/lib/channels/pos-entrada";

const audit = vi.fn(async () => {});
const ensureLeadOfConversation = vi.fn(
  async () => ({ criado: true, leadId: "lead-1" }) as never,
);
const closesRequest = vi.fn(async () => ({ lead: {}, jaEstava: false }) as never);


const acelerarFollowUpInbound = vi.fn(async () => {});
const drenarEventsInbound = vi.fn(async () => {});

vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...(a as [])) }));
vi.mock("@/lib/leads/encerramento", () => ({
  encerraDemanda: (...a: unknown[]) => closesRequest(...(a as [])),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  garantirLeadDaConversa: (...a: unknown[]) => ensureLeadOfConversation(...(a as [])),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: (...a: unknown[]) => acelerarFollowUpInbound(...(a as [])),
  drenarEventosDoInbound: (...a: unknown[]) => drenarEventsInbound(...(a as [])),
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({
  ehContatoDoNumeroInterno: vi.fn(async () => false),
}));

let contactPersonal = false;
let lastUpdate: Record<string, unknown> | null = null;
let rpcCalls: Array<{ nome: string; args: Record<string, unknown> }> = [];


interface Elo {
  eq(column: string, value: unknown): Elo;
  order(column: string, options?: unknown): Elo;
  limit(n: number): Elo;
  is(column: string, value: unknown): Elo;
  not(column: string, op: string, value: unknown): Elo;
  gte(column: string, value: unknown): Elo;
  maybeSingle(): Promise<{ data: unknown; error: null }>;
  then(resolve: (v: { data: unknown[]; error: null }) => void): Promise<void>;
}

function query(table: string): Elo {
  const q: Elo = {
    eq: () => q,
    order: () => q,
    limit: () => q,
    is: () => q,
    not: () => q,
    gte: () => q,
    async maybeSingle() {
      if (table === "contacts") return { data: { is_personal: contactPersonal }, error: null };
      if (table === "channel_sessions") return { data: { metadata: {} }, error: null };
      return { data: null, error: null };
    },
    then(resolve: (v: { data: unknown[]; error: null }) => void) {

      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
  return q;
}

const admin = {
  from(table: string) {
    return {
      update(payload: Record<string, unknown>) {
        lastUpdate = payload;
        const q: Elo = {
          eq: () => q,
          order: () => q,
          limit: () => q,
          is: () => q,
          not: () => q,
          gte: () => q,
          async maybeSingle() {
            return { data: null, error: null };
          },
          then(resolve: (v: { data: unknown[]; error: null }) => void) {
            return Promise.resolve({ data: [], error: null }).then(resolve);
          },
        };
        return q;
      },
      select: () => query(table),
    };
  },
  async rpc(name: string, args: Record<string, unknown>) {
    rpcCalls.push({ nome: name, args });
    return { error: null };
  },
} as never;

const ENTRY: EntradaDeMensagem = {
  organizationId: "org-1",
  contactId: "contato-1",
  conversationId: "conversa-1",
  messageId: "msg-1",
  channelSessionId: "sessao-1",
  texto: "oi, tudo bem?",
  nomeDoContato: "Client",
  requestId: "req-1",
  origem: "canal_de_teste",
};

async function run(over: Partial<EntradaDeMensagem> = {}) {
  const { aplicarEfeitosPosEntrada: applyEffectsPostEntry } = await import("@/lib/channels/pos-entrada");
  await applyEffectsPostEntry(admin, { ...ENTRY, ...over });
}

beforeEach(() => {
  contactPersonal = false;
  lastUpdate = null;
  rpcCalls = [];
  audit.mockClear();
  ensureLeadOfConversation.mockClear();
  ensureLeadOfConversation.mockResolvedValue({ criado: true, leadId: "lead-1" } as never);
  closesRequest.mockClear();
  acelerarFollowUpInbound.mockClear();
  drenarEventsInbound.mockClear();
});

describe("post-input personal contact generates nothing", () => {
  it("does not call AI (queue and response), follow-up or birth", async () => {
    contactPersonal = true;
    await run();

    expect(ensureLeadOfConversation, "negócio não nasce de pessoal").not.toHaveBeenCalled();
    expect(acelerarFollowUpInbound, "follow-up quente não acorda").not.toHaveBeenCalled();
    expect(drenarEventsInbound, "nem o dreno do inbound roda").not.toHaveBeenCalled();
    expect(
      rpcCalls.filter((c) => c.args.p_event_type === "ai_agent.dispatch_requested"),
      "nenhum turno é enfileirado",
    ).toHaveLength(0);
    expect(audit, "nem auditoria de efeito").not.toHaveBeenCalled();
  });

  it("STAFF STOP still blocks (opt-out remains ahead)", async () => {
    contactPersonal = true;
    await run({ texto: "quero PARAR de receber" });

    expect(lastUpdate).toMatchObject({ is_blocked: true, blocked_reason: "stop_keyword" });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contact.blocked" }),
    );

    expect(
      rpcCalls.filter((c) => c.args.p_event_type === "ai_agent.dispatch_requested"),
    ).toHaveLength(0);
    expect(ensureLeadOfConversation).not.toHaveBeenCalled();
  });

  it("normal contact continues generating everything as before", async () => {
    contactPersonal = false;
    await run();

    expect(ensureLeadOfConversation).toHaveBeenCalledTimes(1);
    expect(acelerarFollowUpInbound).toHaveBeenCalledTimes(1);
    expect(drenarEventsInbound).toHaveBeenCalledTimes(1);
    expect(
      rpcCalls.filter((c) => c.args.p_event_type === "ai_agent.dispatch_requested"),
    ).toHaveLength(1);
  });
});

describe("birth of lead personal refusal (second defense)", () => {
  function databaseBirth(personal: boolean, blocked = false) {
    return {
      from() {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                async maybeSingle() {
                  return {
                    data: {
                      is_blocked: blocked,
                      is_personal: personal,
                      display_name: "Fulano",
                      name: null,
                      phone_number: "+5511999999999",
                      source: "whatsapp",
                      source_metadata: null,
                      first_service_at: null,
                    },
                    error: null,
                  };
                },
              }),
            }),
          }),
        };
      },
    } as never;
  }

  it("personal returns personal_contact (never blocked_contact)", async () => {
    const real = await vi.importActual<typeof import("@/lib/leads/nascimento-do-lead")>(
      "@/lib/leads/nascimento-do-lead",
    );
    const r = await real.garantirLeadDaConversa(databaseBirth(true), {
      organizationId: "org-1",
      contactId: "contato-1",
      conversationId: "conversa-1",
      nomeDoContato: "Fulano",
    });
    expect(r).toEqual({ criado: false, motivo: "contato_pessoal" });
  });

  it("blocked keeps returning contact_blocked", async () => {
    const real = await vi.importActual<typeof import("@/lib/leads/nascimento-do-lead")>(
      "@/lib/leads/nascimento-do-lead",
    );
    const r = await real.garantirLeadDaConversa(databaseBirth(false, true), {
      organizationId: "org-1",
      contactId: "contato-1",
      conversationId: "conversa-1",
      nomeDoContato: "Fulano",
    });
    expect(r).toEqual({ criado: false, motivo: "contato_bloqueado" });
  });
});
