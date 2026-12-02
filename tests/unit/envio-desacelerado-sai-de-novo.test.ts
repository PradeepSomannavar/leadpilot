import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: "https://signed.example/a.jpg" }, error: null }),
      }),
    },
  }),
}));
vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveZernioCreds: async () => ({
    accountId: "acc_1",
    apiKey: "chave",
    baseUrl: "https://z.example",
    source: "session" as const,
  }),
}));

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { zernioAdapter } from "@/lib/channels/adapters/zernio";
import {
  codigoDaPlataforma,
  ehLimiteDeVelocidade,
  esperaPedidaPeloCanal,
  segundosDoRetryAfter,
} from "@/lib/channels/erro-da-plataforma";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  ESPERA_MAXIMA_MS,
  ESPERA_MINIMA_MS,
  ESPERA_PADRAO_MS,
  MAX_REENVIOS,
  TETO_DA_ESPERA_DA_FILA_MS,
  esperaDoPedido,
  reenvioDesaceleradoHandler,
  tratarReenvioDesacelerado,
} from "@/lib/messaging/reenvio-desacelerado.handler";
import { EVENTO_REENVIO_DESACELERADO, reenvioDesaceleradoAtende } from "@/lib/messaging/reenvio-desacelerado";
import { reenvioDaMensagem } from "@/lib/messaging/reenvio";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

const ENVELOPE = {
  organizationId: "org-1",
  sessionRef: "acc_1",
  to: "5511900000001",
  providerConversationId: "conv_1",
  kind: "text" as const,
  body: "olá",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the adapter recognizes the request to slow down", () => {
  it("⭐ 131056 in `platformError.code` (the OpenAPI way) → throttle code, does not fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        answer(400, {
          error: "Too many messages sent to this recipient",
          type: "platform_error",
          code: "platform_api_error",
          platform: "whatsapp",
          platformError: { code: 131056, fbtraceId: "abc" },
        }),
      ),
    );
    await expect(zernioAdapter.send(ENVELOPE)).rejects.toThrow(/^zernio_throttled: 400/);
  });

  it("⭐ 429 `rate_limited` → throttle, with `Retry-After` stamped for those who reschedule", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer(429, { error: "Rate limited by Meta", code: "rate_limited" }, { "retry-after": "30" })),
    );
    const error = await zernioAdapter.send(ENVELOPE).catch((e: Error) => e);
    expect(String((error as Error).message)).toMatch(/^zernio_throttled: 429 rate_limited/);
    expect(esperaPedidaPeloCanal((error as Error).message)).toBe(30_000);
  });

  it("429 without `Retry-After`: throttle without stamped wait — whoever reschedules uses their", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(429, { error: "slow down", code: "rate_limited" })));
    const error = (await zernioAdapter.send(ENVELOPE).catch((e: Error) => e)) as Error;
    expect(error.message).toMatch(/^zernio_throttled/);
    expect(esperaPedidaPeloCanal(error.message)).toBeNull();
  });

  it("control: another platform refusal continues to fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        answer(400, { error: "Re-engagement message", code: "platform_api_error", platformError: { code: 131047 } }),
      ),
    );
    await expect(zernioAdapter.send(ENVELOPE)).rejects.toThrow(/^zernio_send_failed/);
  });

  it("`Retry-After` is valid in seconds and in HTTP date", () => {
    expect(segundosDoRetryAfter("45")).toBe(45);
    const now = Date.parse("2026-10-27T12:00:00Z");
    expect(segundosDoRetryAfter("Tue, 27 Oct 2026 12:01:30 GMT", now)).toBe(90);
    expect(segundosDoRetryAfter(null)).toBeNull();
    expect(segundosDoRetryAfter("amanhã")).toBeNull();
  });
});

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

function conversation() {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: "6a76a2dc4b8fe115e5f6c300",
    last_inbound_at: new Date(Date.now() - 3_600_000).toISOString(),
    contacts: { phone_number: "+5511900000001", wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: {
      id: SESSION,
      organization_id: ORG,
      provider: "zernio",
      waha_session_name: null,
      zernio_account_id: "acc_1",
      status: "WORKING",
      archived_at: null,
    },
  };
}

describe("sending writes `queued` and ASKS for a new attempt", () => {
  it("⭐ 429 with Retry-After: the line is `queued` with the reason, and the request is output with the wait", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer(429, { error: "Rate limited", code: "rate_limited" }, { "retry-after": "120" })),
    );
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversation() });
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" };

    const msg = await sendMessageHandler(supabase, ctx, { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput);

    expect((msg as { status: string }).status).toBe("queued");
    expect((msg as { metadata?: Record<string, unknown> }).metadata).toMatchObject({ queued_reason: "zernio_throttled" });
    const orders = capturas.rpcs.filter((r) => r.nome === "emit_event" && r.args.p_event_type === EVENTO_REENVIO_DESACELERADO);
    expect(orders, "um desacelerar, um pedido").toHaveLength(1);
    expect(orders[0]!.args).toMatchObject({
      p_entity_kind: "message",
      p_organization_id: ORG,
      p_payload: { queued_reason: "zernio_throttled", espera_ms: 120_000 },
    });

    expect(capturas.rpcs.some((r) => r.args.p_event_type === "message.failed")).toBe(false);
  });

  it("⭐ campaign (own loop): 429 follows `failed`, with the text that the campaign recognizes, and no request goes out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer(429, { error: "Rate limited", code: "rate_limited" }, { "retry-after": "120" })),
    );
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversation() });
    const ctx: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "webhook_source", id: "campaign:c-1" },
      requestId: "req-2",
    };

    const msg = await sendMessageHandler(supabase, ctx, { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput);

    expect((msg as { status: string }).status).toBe("failed");
    const error = String((msg as { error_message?: string }).error_message ?? "");
    expect(ehLimiteDeVelocidade(codigoDaPlataforma(null, error), error), "a campanha precisa ler o 429").toBe(true);
    expect(capturas.rpcs.some((r) => r.args.p_event_type === EVENTO_REENVIO_DESACELERADO)).toBe(false);
    expect(reenvioDesaceleradoAtende("automation")).toBe(false);
    expect(reenvioDesaceleradoAtende("system")).toBe(false);
  });

  it("the request consumer is on the bus — without it the request stays `pending` forever", () => {
    ensureHandlersRegistered();
    const consumidores = getRegisteredHandlers().filter((h) => h.events.includes(EVENTO_REENVIO_DESACELERADO));
    expect(consumidores.map((h) => h.key)).toEqual([reenvioDesaceleradoHandler.key]);
    expect(reenvioDesaceleradoHandler.naOrgParada, "reenviar é falar com o cliente").toBe("pula");
  });
});



const CREATED = Date.parse("2026-10-27T12:00:00Z");

function event(payload: Record<string, unknown> = {}): EventRow {
  return {
    id: "ev-1",
    organization_id: ORG,
    event_type: EVENTO_REENVIO_DESACELERADO,
    entity_kind: "message",
    entity_id: "msg-1",
    payload: { message_id: "msg-1", queued_reason: "zernio_throttled", espera_ms: null, ...payload },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date(CREATED).toISOString(),
  } as unknown as EventRow;
}

interface State {
  mensagem: Record<string, unknown> | null;

  naFrente: Record<string, unknown> | null;
  jobDoTurno: string | null;

  leitura?: Record<string, unknown>;
}


function databaseFalse(state: State) {
  const updates: { patch: Record<string, unknown>; filtros: Record<string, unknown> }[] = [];
  let version = 1;
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let patch: Record<string, unknown> | null = null;
    const exec = () => {
      if (table === "messages" && patch) {
        const m = state.mensagem;
        const home =
          m &&
          (filters.status === undefined || m.status === filters.status) &&
          (filters.updated_at === undefined || m.updated_at === filters.updated_at);
        updates.push({ patch, filtros: { ...filters } });
        if (!home) return { data: null, error: null };
        Object.assign(m!, patch, { updated_at: `v${++version}` });
        return { data: { id: m!.id, updated_at: m!.updated_at }, error: null };
      }
      if (table === "messages" && filters.conversation_id) {
        return { data: state.naFrente ? [{ id: "msg-0", metadata: state.naFrente }] : [], error: null };
      }
      if (table === "messages") {
        const read = state.leitura ?? state.mensagem;
        return { data: read ? structuredClone(read) : null, error: null };
      }
      if (table === "send_ledger") return { data: state.jobDoTurno ? { job_id: "job-1" } : null, error: null };
      if (table === "job_queue") return { data: state.jobDoTurno ? { status: state.jobDoTurno } : null, error: null };
      return { data: null, error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (p: Record<string, unknown>) => {
        patch = p;
        return chain;
      },
      eq: (c: string, v: unknown) => {
        filters[c] = v;
        return chain;
      },
      neq: () => chain,
      lt: () => chain,
      gt: () => chain,
      limit: () => chain,
      maybeSingle: async () => exec(),
      then: (ok: (v: unknown) => unknown) => {
        const r = exec();
        const data = r.data === null ? [] : Array.isArray(r.data) ? r.data : [r.data];
        return Promise.resolve(ok({ data, error: null }));
      },
    };
    return chain;
  };
  const rpcs: { nome: string; args: Record<string, unknown> }[] = [];
  return {
    admin: { from, rpc: async (name: string, args: Record<string, unknown>) => (rpcs.push({ nome: name, args }), { error: null }) },
    updates,
    rpcs,
  };
}

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "msg-1",
    conversation_id: CONV,
    contact_id: CONTACT,
    direction: "outbound",
    status: "queued",
    type: "text",
    body: "Oi, de qual cidade você é?",
    media_storage_path: null,
    media_mime: null,
    media_size_bytes: null,
    reply_to_message_id: null,
    sent_via: "ai",
    sent_by_user_id: null,
    metadata: { queued_reason: "zernio_throttled", ai_actor_id: "agente-1" },
    created_at: new Date(CREATED - 1_000).toISOString(),
    updated_at: "v1",
    ...over,
  };
}

describe("the consumer sends it again — once, in the same line", () => {
  let state: State;
  beforeEach(() => {
    state = { mensagem: row(), naFrente: null, jobDoTurno: "done" };
  });

  it("wait for what the channel requested, within the range", async () => {
    const database = databaseFalse(state);
    const r = await tratarReenvioDesacelerado(event({ espera_ms: 120_000 }), {
      admin: database.admin as never,
      agora: () => CREATED + 1_000,
      enviar: vi.fn(),
    });
    expect(r).toMatchObject({ status: "retry", retry_at: new Date(CREATED + 120_000).toISOString() });
    expect(database.updates).toHaveLength(0);
    expect(esperaDoPedido(null)).toBe(ESPERA_PADRAO_MS);
    expect(esperaDoPedido(1_000)).toBe(ESPERA_MINIMA_MS);
    expect(esperaDoPedido(86_400_000)).toBe(ESPERA_MAXIMA_MS);
  });

  it("⭐ the time arrives: locks the line, sends it via the send handler with the SAME line and the same author", async () => {
    const database = databaseFalse(state);
    const send = vi.fn(async () => ({ id: "msg-1", status: "sent" }));
    const r = await tratarReenvioDesacelerado(event(), {
      admin: database.admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send as never,
    });

    expect(r).toMatchObject({ status: "ok", detail: "reenvio_sent" });
    expect(send).toHaveBeenCalledOnce();
    const [, ctx, bodyLocal] = send.mock.calls[0] as unknown as [unknown, HandlerCtx, SendMessageInput];
    expect(ctx).toMatchObject({
      organization_id: ORG,
      internalMessageId: "msg-1",
      actor: { type: "ai_agent", id: "agente-1" },
    });
    expect(bodyLocal).toMatchObject({ conversation_id: CONV, type: "text", body: "Oi, de qual cidade você é?" });

    const lock = database.updates[0]!;
    expect(lock.filtros).toMatchObject({ status: "queued", updated_at: "v1" });
    expect(lock.patch.metadata).toEqual({ ai_actor_id: "agente-1", reenvios_automaticos: 1 });
  });

  it("⭐ two consumers who read the line at the same time: only ONE sending (locked by updated_at)", async () => {


    state.leitura = structuredClone(state.mensagem!);
    const database = databaseFalse(state);
    const send = vi.fn(async () => ({ id: "msg-1", status: "sent" }));
    const deps = { admin: database.admin as never, agora: () => CREATED + ESPERA_PADRAO_MS, enviar: send as never };

    const a = await tratarReenvioDesacelerado(event(), deps);
    const b = await tratarReenvioDesacelerado(event(), deps);

    expect(a).toMatchObject({ status: "ok", detail: "reenvio_sent" });
    expect(b).toMatchObject({ status: "skipped", detail: "outro_reenvio_em_curso" });
    expect(send).toHaveBeenCalledOnce();
  });

  it("after it left, a late order will not resend", async () => {
    state.mensagem = row({ status: "sent" });
    const send = vi.fn();
    const r = await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send,
    });
    expect(r).toMatchObject({ status: "skipped", detail: "ja_nao_espera" });
    expect(send).not.toHaveBeenCalled();
  });

  it("after the person taps Resend (which removes the reason), the consumer does not resend", async () => {
    state.mensagem = row({ metadata: { ai_actor_id: "agente-1" } });
    const send = vi.fn();
    const r = await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send,
    });
    expect(r).toMatchObject({ status: "skipped", detail: "ja_nao_espera" });
    expect(send).not.toHaveBeenCalled();
  });

  it("the lock lets the person's resend button read 'in flight' — not 'safe'", () => {
    const base = { organization_id: ORG, conversation_id: CONV, direction: "outbound", sent_via: "user", sent_by_user_id: USER, type: "text", body: "oi", status: "queued", error_code: null, media_storage_path: null };
    const who = { userId: USER, podeReenviarDeOutros: false, agora: Date.parse("2026-10-27T12:01:00Z") };
    expect(reenvioDaMensagem({ ...base, metadata: { queued_reason: "zernio_throttled" } }, who)).toBe("seguro");
    expect(
      reenvioDaMensagem({ ...base, metadata: { reenvios_automaticos: 1 }, updated_at: "2026-10-27T12:00:59Z" }, who),
    ).toBe("nenhum");
  });

  it("message from the agent whose shift is still alive: the shift is owned, wait", async () => {
    state.jobDoTurno = "running";
    const send = vi.fn();
    const r = await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send,
    });
    expect(r).toMatchObject({ status: "retry", detail: "turno_ainda_e_dono" });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["ainda com o motivo", { queued_reason: "zernio_throttled" }],
    ["travada por outra nova tentativa", { reenvios_automaticos: 1 }],
  ])("the one behind waits for the one in front (%s) — they come out in the order in which they were written", async (caseValue, metadata) => {
    state.naFrente = metadata;
    const send = vi.fn();
    const r = await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send,
    });
    expect(r).toMatchObject({ status: "retry", detail: "espera_a_da_frente" });
    expect(send).not.toHaveBeenCalled();
  });

  it("⭐ the one in front stuck for ANOTHER reason (channel without credentials) does not stop the conversation", async () => {
    state.naFrente = { queued_reason: "zernio_not_configured" };
    const send = vi.fn(async () => ({ id: "msg-1", status: "sent" }));
    const r = await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send as never,
    });
    expect(r).toMatchObject({ status: "ok", detail: "reenvio_sent" });
  });

  it("and the wait for the one in front has a ceiling: past it, the one behind continues alone", async () => {
    state.naFrente = { queued_reason: "zernio_throttled" };
    const send = vi.fn(async () => ({ id: "msg-1", status: "sent" }));
    const r = await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + TETO_DA_ESPERA_DA_FILA_MS,
      enviar: send as never,
    });
    expect(r).toMatchObject({ status: "ok", detail: "reenvio_sent" });
  });

  it.each(["automation", "system"])(
    "origin `%s` has its own retry loop — the consumer does not enter (two owners, two messages)",
    async (sentVia) => {
      state.mensagem = row({ sent_via: sentVia });
      const send = vi.fn();
      const r = await tratarReenvioDesacelerado(event(), {
        admin: databaseFalse(state).admin as never,
        agora: () => CREATED + ESPERA_PADRAO_MS,
        enviar: send,
      });
      expect(r).toMatchObject({ status: "skipped", detail: "tem_outro_dono" });
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("the person who wrote remains the author of the new attempt", async () => {
    state.mensagem = row({ sent_via: "user", sent_by_user_id: USER, metadata: { queued_reason: "zernio_throttled" } });
    const send = vi.fn(async () => ({ id: "msg-1", status: "sent" }));
    await tratarReenvioDesacelerado(event(), {
      admin: databaseFalse(state).admin as never,
      agora: () => CREATED + ESPERA_PADRAO_MS,
      enviar: send as never,
    });
    expect((send.mock.calls[0] as unknown as [unknown, HandlerCtx])[1].actor).toEqual({ type: "user", id: USER });
  });

  it("⭐ attempts exhausted: `failed` with the reason, and failure becomes `message.failed`", async () => {
    state.mensagem = row({ metadata: { queued_reason: "zernio_throttled", reenvios_automaticos: MAX_REENVIOS } });
    const database = databaseFalse(state);
    const send = vi.fn();
    const r = await tratarReenvioDesacelerado(event(), { admin: database.admin as never, agora: () => CREATED + ESPERA_PADRAO_MS, enviar: send });
    expect(r).toMatchObject({ status: "ok", detail: "desistiu" });
    expect(send).not.toHaveBeenCalled();
    expect(state.mensagem).toMatchObject({ status: "failed", error_code: "zernio_throttled" });
    expect(database.rpcs.find((x) => x.args.p_event_type === "message.failed")?.args).toMatchObject({
      p_payload: { message_id: "msg-1", erro: { codigo: "zernio_throttled" } },
    });
  });

  it("refusal to send before the channel (e.g.: window closed): `failed` with the code, never waiting forever", async () => {
    const database = databaseFalse(state);
    const send = vi.fn(async () => {
      throw new ApiError(422, "janela_fechada", undefined, "req", "Janela de 24 horas fechada");
    });
    const r = await tratarReenvioDesacelerado(event(), { admin: database.admin as never, agora: () => CREATED + ESPERA_PADRAO_MS, enviar: send as never });
    expect(r).toMatchObject({ status: "ok", detail: "recusado_janela_fechada" });
    expect(state.mensagem).toMatchObject({ status: "failed", error_code: "janela_fechada" });
  });

  it("unexpected error: return the reason to the line and try on the next tick", async () => {
    const database = databaseFalse(state);
    const send = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const r = await tratarReenvioDesacelerado(event(), { admin: database.admin as never, agora: () => CREATED + ESPERA_PADRAO_MS, enviar: send as never });
    expect(r).toMatchObject({ status: "retry", detail: "falha_transitoria" });
    expect(state.mensagem).toMatchObject({ status: "queued", metadata: { queued_reason: "zernio_throttled", reenvios_automaticos: 1 } });
  });

  it("media outside the conversation folder is not rebuilt — the handler would reject it and the wait would become a failure", async () => {
    state.mensagem = row({ type: "image", body: null, media_storage_path: "org/outra/coisa.jpg" });
    const send = vi.fn();
    const r = await tratarReenvioDesacelerado(event(), { admin: databaseFalse(state).admin as never, agora: () => CREATED + ESPERA_PADRAO_MS, enviar: send });
    expect(r).toMatchObject({ status: "skipped", detail: "conteudo_nao_reenviavel" });
  });
});
