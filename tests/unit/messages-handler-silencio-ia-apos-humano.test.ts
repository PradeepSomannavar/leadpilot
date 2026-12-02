import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendMessageHandler } from '@/app/api/v1/messages/_handler';
import type { HandlerCtx } from '@/lib/api/handlers/types';
import type { SendMessageInput } from '@/lib/schemas';
import { criarDubleDoHandler } from '@/tests/helpers/duble-do-handler';

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/send-whatsapp";
import "@/lib/automation/actions/send-ai-message";
import type { ActionCtx } from "@/lib/automation/types";
import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";
const generation = vi.hoisted(() => ({ run: async () => ({ ok: true as const, texto: "Resposta gerada" }), authorize: vi.fn(async () => {}) }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({ gerarAbordagemDeFormulario: () => generation.run() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/dados-do-formulario", () => ({ dadosDoFormularioDoContexto: async () => ({ dados: {}, origem: "form", origemDaAbordagem: "formulario" }) }));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ autorizarContatoParaIA: generation.authorize }));
const pacing = vi.hoisted(() => ({ run: async () => {} }));
vi.mock("@/lib/automation/throttle", () => ({ espacarEnvio: () => pacing.run(), checkDailyLimit: vi.fn() }));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock('@/lib/audit', () => ({ audit: vi.fn(async () => {}) }));

const ORG = '11111111-1111-4111-8111-111111111111';
const CONV = '22222222-2222-4222-8222-222222222222';
const CONTACT = '33333333-3333-4333-8333-333333333333';
const SESSION = '44444444-4444-4444-8444-444444444444';
const USER = '55555555-5555-4555-8555-555555555555';
const AGENT_RUN = '66666666-6666-4666-8666-666666666666';

type Row = Record<string, unknown>;

function conversationRow(botSilencedUntil: string | null): Row {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: botSilencedUntil,
    contacts: { phone_number: '+5531999998888', wa_identity: null, is_blocked: false },
    channel_sessions: { provider: 'waha', waha_session_name: 'default', status: 'WORKING' },
  };
}

const RPC_PATTERN = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONV,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
  status: "open",
  demanda_fechada_em: null,
};

function doubleDo(botSilencedUntil: string | null, snapshot?: () => Record<string, unknown>) {
  const { supabase, capturas } = criarDubleDoHandler({
    conversation: conversationRow(botSilencedUntil),
    rpcData: snapshot ?? RPC_PATTERN,
  });
  return { supabase, patches: capturas.patches.conversations! };
}

const input = { conversation_id: CONV, type: 'text', body: 'oi' } as SendMessageInput;

function wahaConfigured() {
  vi.stubEnv('WAHA_API_BASE_URL', 'http://localhost:3030');
  vi.stubEnv('WAHA_API_KEY', 'hash123');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: { id: 'BARE1' } }), { status: 200 })));
}

afterEach(() => {
  pacing.run = async () => {};
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('sendMessageHandler — 5min AI silence after human manual response', () => {
  it('human sends message in a conversation without silence → bot_silenced_until turns ~now+5min', async () => {
    wahaConfigured();
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'user', id: USER }, requestId: 'req-1' };
    const { supabase, patches } = doubleDo(null);

    const before = Date.now();
    await sendMessageHandler(supabase, ctx, input);
    const after = Date.now();

    const convPatch = patches[patches.length - 1]!;
    expect(convPatch.bot_silenced_until, 'não silenciou a IA após resposta manual').toBeDefined();
    const silencedUntil = new Date(convPatch.bot_silenced_until as string).getTime();
    expect(silencedUntil).toBeGreaterThanOrEqual(before + 5 * 60 * 1000 - 1000);
    expect(silencedUntil).toBeLessThanOrEqual(after + 5 * 60 * 1000 + 1000);
  });

  it('AI sends message (ai_agent) → DO NOT touch bot_silenced_until', async () => {
    wahaConfigured();
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'ai_agent', id: AGENT_RUN, role: 'agent' }, requestId: 'req-2', serviceBoundary: { organization_id: ORG, contact_id: CONTACT, conversation_id: CONV, service_revision: 1, demanda_id: null, demanda_revision: null } };
    const { supabase, patches } = doubleDo(null);

    await sendMessageHandler(supabase, ctx, input);

    const convPatch = patches[patches.length - 1]!;
    expect(convPatch.bot_silenced_until, 'a IA silenciou a si mesma ao responder').toBeUndefined();
  });

  it('permanent handoff (infinity) already active → manual response DOES NOT shorten to 5min', async () => {
    wahaConfigured();
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'user', id: USER }, requestId: 'req-3' };
    const { supabase, patches } = doubleDo('infinity');

    await sendMessageHandler(supabase, ctx, input);

    const convPatch = patches[patches.length - 1]!;
    expect(convPatch.bot_silenced_until, 'rebaixou o handoff permanente para uma janela de 5min').toBeUndefined();
  });

  it('finite silence longer than 5min (e.g.: 30min) → manual response does not shorten', async () => {
    wahaConfigured();
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'user', id: USER }, requestId: 'req-4' };
    const trintaMin = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const { supabase, patches } = doubleDo(trintaMin);

    await sendMessageHandler(supabase, ctx, input);

    const convPatch = patches[patches.length - 1]!;
    expect(convPatch.bot_silenced_until, 'encurtou um silêncio maior já setado').toBeUndefined();
  });

  it('finite silence less than 5min (e.g.: 1min) → manual response extends (sliding window)', async () => {
    wahaConfigured();
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'user', id: USER }, requestId: 'req-5' };
    const oneMin = new Date(Date.now() + 60 * 1000).toISOString();
    const { supabase, patches } = doubleDo(oneMin);

    const before = Date.now();
    await sendMessageHandler(supabase, ctx, input);

    const convPatch = patches[patches.length - 1]!;
    expect(convPatch.bot_silenced_until, 'não renovou a janela com a nova mensagem').toBeDefined();
    const silencedUntil = new Date(convPatch.bot_silenced_until as string).getTime();
    expect(silencedUntil).toBeGreaterThanOrEqual(before + 5 * 60 * 1000 - 1000);
  });
});


it('sink refuses close/reopen occurring after the first reading and receiver receives zero', async () => {
  const received: string[] = [];
  const receiver = createServer((req, response) => { received.push(req.url ?? ""); response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ id: { id: 'REAL1' } })); });
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  try {
    const address = receiver.address(); if (!address || typeof address === 'string') throw new Error('receiver');
    vi.stubEnv('WAHA_API_BASE_URL', `http://127.0.0.1:${address.port}`);
    vi.stubEnv('WAHA_API_KEY', 'local-test');
    const boundary = { organization_id: ORG, contact_id: CONTACT, conversation_id: CONV, service_revision: 1, demanda_id: null, demanda_revision: null };
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: 'ai_agent', id: AGENT_RUN, role: 'agent' }, requestId: 'sink-test', serviceBoundary: boundary };
    for (const changed of [{ status: 'closed', service_revision: 2 }, { status: 'open', service_revision: 3 }]) {
      let reads = 0;
      const { supabase } = doubleDo(null, () => ({ ...boundary, status: 'open', demanda_fechada_em: null, ...(reads++ === 0 ? {} : changed) }));
      await expect(sendMessageHandler(supabase, ctx, input)).rejects.toThrow('service_boundary_stale');
      expect(reads).toBe(2);
      expect(received).toHaveLength(0);
    }


    let reads = 0;
    const late = doubleDo(null, () => ({ ...boundary, status: 'open', demanda_fechada_em: null, service_revision: reads++ < 2 ? 1 : 3 }));
    await expect(sendMessageHandler(late.supabase, ctx, input)).rejects.toThrow('service_boundary_stale');
    expect(reads).toBe(3);
    expect(received.filter((url) => url.endsWith('/sendText'))).toHaveLength(0);

    await sendMessageHandler(doubleDo(null).supabase, ctx, input);
    expect(received.filter((url) => url.endsWith("/sendText"))).toHaveLength(1);
  } finally { await new Promise<void>((resolve) => receiver.close(() => resolve())); }
});


it("automation action preserves origin during pacing and two current sends arrive at the receiver", async () => {
  const hits: string[] = [];
  const receiver = createServer((req, response) => { hits.push(req.url ?? ""); response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ id: { id: "ACTION" } })); });
  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  try {
    const address = receiver.address(); if (!address || typeof address === "string") throw new Error("receiver");
    vi.stubEnv("WAHA_API_BASE_URL", `http://127.0.0.1:${address.port}`);
    vi.stubEnv("WAHA_API_KEY", "local-test");
    const boundary = { organization_id: ORG, contact_id: CONTACT, conversation_id: CONV, service_revision: 1, demanda_id: null, demanda_revision: null };
    let revision = 1;
    const { supabase } = doubleDo(null, () => ({ ...boundary, service_revision: revision, status: "open", demanda_fechada_em: null }));
    const ctx = { admin: supabase, organizationId: ORG, ruleId: USER, ruleName: "Test", requestId: "rule-test",
      serviceBoundaries: new Map(), event: { event_type: "lead.created", payload: { service_origin: { kind: "continuation", boundary } } },
      context: { contact: { id: CONTACT, phone_number: "+5531999998888" } } } as unknown as ActionCtx;
    const action = getAction("send_whatsapp_message")!;
    const config = { channel_session_id: SESSION, template: "Olá" };
    pacing.run = async () => { revision = 3; };
    expect((await action.execute(ctx, config)).status).toBe("failed");
    expect(hits).toHaveLength(0);
    revision = 1; pacing.run = async () => {};
    expect((await action.execute(ctx, config)).status).toBe("success");
    expect((await action.execute(ctx, config)).status).toBe("success");
    expect(hits.filter((url) => url.endsWith("/sendText"))).toHaveLength(2);
    revision = 3;
    expect((await action.execute(ctx, config)).status).toBe("failed");
    expect(hits.filter((url) => url.endsWith("/sendText"))).toHaveLength(2);

    revision = 1;
    generation.authorize.mockClear();
    generation.run = async () => { revision = 3; return { ok: true, texto: "Resposta gerada" }; };
    const ai = getAction("send_ai_message")!;
    const aiConfig = { channel_session_id: SESSION, agent_id: AGENT_RUN, instruction: "Responda" };
    expect((await ai.execute(ctx, aiConfig)).status).toBe("failed");
    expect(generation.authorize).not.toHaveBeenCalled();
    expect(hits.filter((url) => url.endsWith("/sendText"))).toHaveLength(2);
    revision = 1; generation.run = async () => ({ ok: true, texto: "Resposta gerada" });
    expect((await ai.execute(ctx, aiConfig)).status).toBe("success");
    expect(generation.authorize).toHaveBeenCalledTimes(1);
    expect(hits.filter((url) => url.endsWith("/sendText"))).toHaveLength(3);
    revision = 3;
    const old = await avisarLeadDoCrm(supabase, { organizationId: ORG, contactId: CONTACT, conversationId: CONV, reason: "Caso antigo", serviceBoundary: boundary });
    expect(old.avisado).toBe(false);
    expect(old.avisado ? null : old.porque).not.toMatch(/^(ia_nunca_falou_nesta_conversa|aviso_ja_enviado_na_janela)$/);
    expect(hits.filter((url) => url.endsWith("/sendText"))).toHaveLength(3);

    const notice = await avisarLeadDoCrm(supabase, { organizationId: ORG, contactId: CONTACT, conversationId: CONV, reason: "requested_human" });
    expect(notice.avisado).toBe(true);
    expect(hits.filter((url) => url.endsWith("/sendText"))).toHaveLength(4);
  } finally { await new Promise<void>((resolve) => receiver.close(() => resolve())); }
});
