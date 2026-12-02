import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { canalDoEventoDesativado } from "@/lib/channels/desativado";


const channel = { desativado: true, leituraFalha: false };


function chainOfChannel() {
  const self: Record<string, unknown> = {
    select: () => self,
    eq: () => self,
    maybeSingle: async () => {
      if (channel.leituraFalha) throw new Error("leitura falhou (dublê)");
      return {
        data: channel.desativado ? { metadata: { disabled: true } } : { metadata: {} },
        error: null,
      };
    },
  };
  return self;
}


function chainAny() {
  const self: Record<string, unknown> = {
    select: () => self,
    eq: () => self,
    order: () => self,
    limit: () => self,
    maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown) => ok({ data: [], error: null }),
  };
  return self;
}

function adminDublho() {
  return {
    from: (table: string) =>
      table === "channel_sessions" ? chainOfChannel() : chainAny(),
  } as never;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => adminDublho(),
}));


const sendPushOfOrg = vi.fn(async (orgLocal: string, payloadLocal: unknown) => ({ sent: 1, gone: 0 }));
const sendPushWhoVeConversation = vi.fn(async (orgLocal: string, convLocal: string, payloadLocal: unknown) => ({
  sent: 1,
  gone: 0,
}));
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushDaOrg: (org: string, payload: unknown) => sendPushOfOrg(org, payload),
  enviarPushAQuemVeAConversa: (org: string, conv: string, payload: unknown) =>
    sendPushWhoVeConversation(org, conv, payload),
  enviarPushAoUsuario: async () => ({ sent: 0, gone: 0 }),
}));
vi.mock("@/lib/notifications/vapid", () => ({ vapidPronto: () => true }));
vi.mock("@/lib/branding/saida", () => ({ marcaDaSaida: async () => ({ nome: "Branding" }) }));


const applyReactivityEvent = vi.fn(async (dbLocal: unknown, clockLocal: unknown, rowLocal: unknown) => ({
  matched: true,
  reacted: 1,
}));
const applyTextInFollowups = vi.fn(async (adminLocal: unknown, optsLocal: unknown) => undefined);
vi.mock("@/lib/followup/reactivity", () => ({
  applyReactivityEvent: (db: unknown, clock: unknown, row: unknown) =>
    applyReactivityEvent(db, clock, row),
  createSupabaseReactivityClient: () => ({}),
}));
vi.mock("@/lib/followup/aplicar-inbound", () => ({
  aplicarTextoNosFollowups: (admin: unknown, opts: unknown) =>
    applyTextInFollowups(admin, opts),
  avancarFollowupsAtivosDoContato: async () => undefined,
  textoDoPayloadInbound: () => "oi",
}));


const appliesTriggerOfReturn = vi.fn(async (depsLocal: unknown, rowLocal: unknown) => ({
  matched: true, enrolled: 1, contact_id: "contato-1",
  pointers_armados: 1, skipped_stale_origin: 0, skipped_existing: 0,
  pointers_barrados_pelo_gate: 0, skipped_gap: 0, skipped_humano: 0,
  skipped_grupo: 0, skipped_bloqueado: 0,
}));
vi.mock("@/lib/followup/gatilho-retorno", () => ({
  EVENTO_DE_RETORNO: "message.received",
  aplicaGatilhoDeRetorno: (deps: unknown, row: unknown) => appliesTriggerOfReturn(deps, row),
  createSupabaseGatilhoRetornoDb: () => ({}),
}));
vi.mock("@/lib/followup/agent-followup-gate", () => ({
  createSupabaseFollowupGateDb: () => ({}),
}));


const runAutomationForEvent = vi.fn(async (adminLocal: unknown, rowLocal: unknown) => ({
  consumer_key: "automation-rules", status: "ok" as const, detail: "no_rules",
}));
vi.mock("@/lib/automation/engine", () => ({
  AUTOMATION_CONSUMER_KEY: "automation-rules",
  runAutomationForEvent: (admin: unknown, row: unknown) => runAutomationForEvent(admin, row),
}));


vi.mock("@/lib/automation/actions/register-all", () => ({}));

import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { followupReactivityHandler } from "@/lib/followup/reactivity.handler";
import { followupGatilhoRetornoHandler } from "@/lib/followup/gatilho-retorno.handler";
import { automationRulesHandler } from "@/lib/automation/engine.handler";

function event(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "evt-1",
    organization_id: "org-1",
    event_type: "message.received",
    entity_kind: "message",
    entity_id: "msg-1",
    payload: {
      message_id: "msg-1",
      conversation_id: "conv-1",
      contact_id: "contato-1",
      direction: "inbound",
      type: "text",
      status: "received",
      external_id: null,
      channel_session_id: "canal-1",
      body_preview: "oi",
    },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...over,
  };
}

beforeEach(() => {
  channel.desativado = true;
  channel.leituraFalha = false;
  sendPushOfOrg.mockClear();
  sendPushWhoVeConversation.mockClear();
  applyReactivityEvent.mockClear();
  applyTextInFollowups.mockClear();
  appliesTriggerOfReturn.mockClear();
  runAutomationForEvent.mockClear();
});

describe("ruler —EventchannelDisabled", () => {
  it.each([
    ["canal desativado", { desativado: true, leituraFalha: false }, true],
    ["canal ligado", { desativado: false, leituraFalha: false }, false],
    ["leitura falha → abre (mesma régua da lista da inbox)", { desativado: true, leituraFalha: true }, false],
  ])("%s", async (label, state, expected) => {
    channel.desativado = state.desativado;
    channel.leituraFalha = state.leituraFalha;
    await expect(
      canalDoEventoDesativado(adminDublho(), "org-1", { channel_session_id: "canal-1" }),
    ).resolves.toBe(expected);
  });

  it("event without channel in payload does not pay any way (lead.*, handoff)", async () => {
    const from = vi.fn();
    const db = { from } as never;
    await expect(canalDoEventoDesativado(db, "org-1", { lead_id: "lead-1" })).resolves.toBe(false);
    await expect(canalDoEventoDesativado(db, "org-1", null)).resolves.toBe(false);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("consumer 1 — push on cell phone", () => {
  it("channel paused → skipped and NO push comes out", async () => {
    const r = await webPushInboundHandler.handle(event());
    expect(r).toMatchObject({ status: "skipped", detail: "canal_desativado" });
    expect(sendPushOfOrg).not.toHaveBeenCalled();
    expect(sendPushWhoVeConversation).not.toHaveBeenCalled();
  });

  it("channel on → the push comes out (the guard did not swallow the good path)", async () => {
    channel.desativado = false;
    const r = await webPushInboundHandler.handle(event());
    expect(r.status).toBe("ok");
    expect(sendPushWhoVeConversation).toHaveBeenCalledTimes(1);
  });

  it("group on paused channel → skipped and NO push comes out", async () => {
    const r = await webPushInboundHandler.handle(event({ event_type: "message.group_received" }));
    expect(r).toMatchObject({ status: "skipped", detail: "canal_desativado" });
    expect(sendPushOfOrg).not.toHaveBeenCalled();
    expect(sendPushWhoVeConversation).not.toHaveBeenCalled();
  });

  it("group on channel on → push exits", async () => {
    channel.desativado = false;
    const r = await webPushInboundHandler.handle(event({ event_type: "message.group_received" }));
    expect(r.status).toBe("ok");
    expect(sendPushWhoVeConversation).toHaveBeenCalledTimes(1);
  });
});

describe("consumer 2 — follow-up flow", () => {
  it("channel paused → skipped, the stream does not advance or record text", async () => {
    const r = await followupReactivityHandler.handle(event());
    expect(r).toMatchObject({ status: "skipped", detail: "canal_desativado" });
    expect(applyReactivityEvent).not.toHaveBeenCalled();
    expect(applyTextInFollowups).not.toHaveBeenCalled();
  });

  it("channel on → reactivity rotates", async () => {
    channel.desativado = false;
    const r = await followupReactivityHandler.handle(event());
    expect(applyReactivityEvent).toHaveBeenCalledTimes(1);
    expect(r.status).toBe("ok");
  });
});

describe("consumer 3 — return trigger", () => {
  it("channel paused → skipped, the contact is not subscribed to the return", async () => {
    const r = await followupGatilhoRetornoHandler.handle(event());
    expect(r).toMatchObject({ status: "skipped", detail: "canal_desativado" });
    expect(appliesTriggerOfReturn).not.toHaveBeenCalled();
  });

  it("channel on → the trigger arms", async () => {
    channel.desativado = false;
    const r = await followupGatilhoRetornoHandler.handle(event());
    expect(appliesTriggerOfReturn).toHaveBeenCalledTimes(1);
    expect(r.status).toBe("ok");
  });
});

describe("consumer 4 — automation rule and OUTPUT webhook", () => {
  it("channel paused → skipped, the engine does not run and no HTTP webhook comes out", async () => {
    const r = await automationRulesHandler.handle(event());
    expect(r).toMatchObject({ status: "skipped", detail: "canal_desativado" });
    expect(runAutomationForEvent).not.toHaveBeenCalled();
  });

  it("channel on → the motor runs (the guard did not turn off the automation)", async () => {
    channel.desativado = false;
    const r = await automationRulesHandler.handle(event());
    expect(runAutomationForEvent).toHaveBeenCalledTimes(1);
    expect(r.status).toBe("ok");
  });

  it("event without channel_session_id (lead.assigned) passes — channel is guarded", async () => {
    channel.desativado = true;
    await automationRulesHandler.handle(
      event({ event_type: "lead.assigned", entity_kind: "lead", payload: { lead_id: "lead-1" } }),
    );
    expect(runAutomationForEvent).toHaveBeenCalledTimes(1);
  });
});
