import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  avisoDaContinua,
  CODIGO_NUMERO_DE_OUTRO,
  MENSAGEM_DO_NUMERO,
  modeloDaContinua,
  quadroDoNumero,
  vereditoDoNumero,
  type QuadroDoNumero,
} from "@/lib/channels/numero-do-atendente";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const ATTENDANT = "33333333-3333-4333-8333-333333333333";
const COLLEAGUE = "44444444-4444-4444-8444-444444444444";
const POLICY = "55555555-5555-4555-8555-555555555555";
const MY_POLICY = "66666666-6666-4666-8666-666666666666";
const MY_SESSION = "77777777-7777-4777-8777-777777777777";

const NEW = "88888888-8888-4888-8888-888888888888";


type Row = Record<string, unknown>;

function databaseFalse(options: {
  policies: Row[];
  responsibles: Row[];
  sessions?: Row[];
  erroEm?: "channel_routing_policies" | "channel_routing_responsibles" | "channel_sessions";
}) {
  const tables: Record<string, Row[]> = {
    channel_routing_policies: options.policies,
    channel_routing_responsibles: options.responsibles,
    channel_sessions: options.sessions ?? [],
  };

  const from = (name: string) => {
    const rows = tables[name] ?? [];
    const filters: Array<[string, unknown]> = [];
    const lists: Array<[string, unknown[]]> = [];
    const home = (l: Row) =>
      filters.every(([c, v]) => l[c] === v) && lists.every(([c, vs]) => vs.includes(l[c]));
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (c: string, v: unknown) => (filters.push([c, v]), b);
    b.in = (c: string, vs: unknown[]) => (lists.push([c, vs]), b);
    const read = () => {
      if (options.erroEm === name) return { data: null, error: { message: "indisponivel" } };
      return { data: rows.filter(home), error: null };
    };
    b.maybeSingle = async () => {
      const r = read();
      if (r.error) return r;
      return { data: r.data[0] ?? null, error: null };
    };
    b.then = (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
      Promise.resolve(read()).then(ok, error);
    return b;
  };

  return { from } as unknown as SupabaseClient;
}

const READING = { organizationId: ORG, channelSessionId: SESSION, provider: "waha", userId: ATTENDANT };


function withNumberOwn(session: Row = {}, errorIn?: "channel_sessions") {
  return databaseFalse({
    policies: [
      { id: POLICY, organization_id: ORG, channel_session_id: SESSION },
      { id: MY_POLICY, organization_id: ORG, channel_session_id: MY_SESSION },
    ],
    responsibles: [
      { policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG },
      { policy_id: MY_POLICY, user_id: ATTENDANT, organization_id: ORG },
    ],
    sessions: [
      { id: MY_SESSION, organization_id: ORG, provider: "waha", status: "WORKING", archived_at: null, metadata: {}, ...session },
    ],
    erroEm: errorIn,
  });
}

describe("#3642 — the decision: can anyone answering to this number send it?", () => {
  it("organization without a number per salesperson: release (control — nothing changes)", () => {
    const board: QuadroDoNumero = {
      roteamentoPorVendedor: false,
      atendenteRespondePelaSessao: false,
      atendenteTemNumero: false,
    };
    expect(vereditoDoNumero(board)).toEqual({ ok: true });
  });

  it("whoever responds to this number sends (including to the SHARED number)", () => {
    expect(
      vereditoDoNumero({
        roteamentoPorVendedor: true,
        atendenteRespondePelaSessao: true,
        atendenteTemNumero: true,
      }),
    ).toEqual({ ok: true });
  });

  it("seller with his own number DOES NOT respond for the conversation on his colleague's number", () => {
    expect(
      vereditoDoNumero({
        roteamentoPorVendedor: true,
        atendenteRespondePelaSessao: false,
        atendenteTemNumero: true,
      }),
    ).toEqual({ ok: false, codigo: CODIGO_NUMERO_DE_OUTRO });
  });

  it("doc 237, 1-B: those who DO NOT have their own number respond as they do today, even when not on the list", () => {
    expect(
      vereditoDoNumero({
        roteamentoPorVendedor: true,
        atendenteRespondePelaSessao: false,
        atendenteTemNumero: false,
      }),
    ).toEqual({ ok: true });
  });

  it("refusal tells you what to do, without promising someone else's number", () => {
    expect(MENSAGEM_DO_NUMERO[CODIGO_NUMERO_DE_OUTRO]).toMatch(/This conversation is on another agent's number, and you have your own number\./);
    expect(MENSAGEM_DO_NUMERO[CODIGO_NUMERO_DE_OUTRO]).toMatch(/Reply to the customer from the conversation on your number, or ask for this one to be transferred to you\./);
  });
});

describe("#3642 — reading the routing (frameOfNumero)", () => {
  it("number without policy: the installation does not separate numbers by seller", async () => {
    const db = databaseFalse({ policies: [], responsibles: [] });
    const r = await quadroDoNumero(db, READING);
    expect(r).toEqual({
      leitura: "ok",
      quadro: { roteamentoPorVendedor: false, atendenteRespondePelaSessao: true, atendenteTemNumero: false },
    });
  });

  it("conversation without session: there is no number to check", async () => {
    const db = databaseFalse({ policies: [], responsibles: [] });
    const r = await quadroDoNumero(db, { ...READING, channelSessionId: null });
    expect(r).toEqual({
      leitura: "ok",
      quadro: { roteamentoPorVendedor: false, atendenteRespondePelaSessao: true, atendenteTemNumero: false },
    });
  });

  it("policy with those responsible: whoever is on the list responds by number", async () => {
    const db = databaseFalse({
      policies: [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION }],
      responsibles: [
        { policy_id: POLICY, user_id: ATTENDANT, organization_id: ORG },
        { policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG },
      ],
    });
    const r = await quadroDoNumero(db, READING);
    expect(r).toEqual({
      leitura: "ok",
      quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: true, atendenteTemNumero: true },
    });
  });

  it("outside the list, with its own number CONNECTED from the same channel: the number belongs to ANOTHER", async () => {
    const r = await quadroDoNumero(withNumberOwn(), READING);
    expect(r).toEqual({
      leitura: "ok",
      quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: false, atendenteTemNumero: true },
    });
  });

  it("your own number that is disconnected, archived, deactivated or from another channel does NOT count as having a number", async () => {
    for (const session of [
      { status: "STOPPED" },
      { archived_at: "2026-10-01T00:00:00.000Z" },
      { metadata: { disabled: true } },
      { provider: "zernio_social" },
    ]) {
      const r = await quadroDoNumero(withNumberOwn(session), READING);
      expect(r, JSON.stringify(session)).toEqual({
        leitura: "ok",
        quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: false, atendenteTemNumero: false },
      });
    }
  });

  it("reading sessions that fail also does not release", async () => {
    expect(await quadroDoNumero(withNumberOwn({}, "channel_sessions"), READING)).toEqual({
      leitura: "indisponivel",
    });
  });

  it("out of the list and without any number: NO number connected", async () => {
    const db = databaseFalse({
      policies: [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION }],
      responsibles: [{ policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG }],
    });
    const r = await quadroDoNumero(db, READING);
    expect(r).toEqual({
      leitura: "ok",
      quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: false, atendenteTemNumero: false },
    });
  });

  it("policy without responsible (number in assembly): the rule is not valid yet", async () => {
    const db = databaseFalse({
      policies: [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION }],
      responsibles: [],
    });
    const r = await quadroDoNumero(db, READING);
    expect(r).toEqual({
      leitura: "ok",
      quadro: { roteamentoPorVendedor: false, atendenteRespondePelaSessao: true, atendenteTemNumero: false },
    });
  });

  it("read that fails DOES NOT release: send path fails closed", async () => {
    const db = databaseFalse({
      policies: [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION }],
      responsibles: [],
      erroEm: "channel_routing_policies",
    });
    expect(await quadroDoNumero(db, READING)).toEqual({ leitura: "indisponivel" });
  });

  it("reading by those responsible that fails also does not release", async () => {
    const db = databaseFalse({
      policies: [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION }],
      responsibles: [],
      erroEm: "channel_routing_responsibles",
    });
    expect(await quadroDoNumero(db, READING)).toEqual({ leitura: "indisponivel" });
  });
});

describe("#3732 — the warning of the conversation that continues (pure, without bank)", () => {
  it("the number belongs to WHOEVER ANSWERS: the phrase names the person", () => {
    expect(modeloDaContinua({ nome: "Ana Lima", propria: false })).toMatch(/This conversation continues on \{nome\}'s number, in another conversation with the same contact\./);
    expect(modeloDaContinua({ nome: "Ana Lima", propria: false })).toMatch(/Open that conversation to reply\./i);
  });

  it("when the new conversation is on the sender's number, the sentence is that of the number itself", () => {
    const template = modeloDaContinua({ nome: "Ana Lima", propria: true });
    expect(template).toMatch(/This conversation continues on your number, in another conversation with the same contact\./);

    expect(template).not.toMatch(/\{nome\}/);
  });

  it("without a recorded name, the phrase does not invent a name", () => {
    const template = modeloDaContinua({ nome: null, propria: false });
    expect(template).not.toMatch(/\{nome\}/);
    expect(template).toMatch(/another agent/);
  });

  it("the detail of the refusal becomes a warning on the screen, with the ID of the new conversation", () => {
    const notice = avisoDaContinua(CODIGO_NUMERO_DE_OUTRO, {
      channel_session_id: SESSION,
      conversa_que_continua: { id: NEW, nome: "Ana Lima", propria: false },
    });
    expect(notice).toEqual({
      conversaId: NEW,
      modelo: modeloDaContinua({ nome: "Ana Lima", propria: false }),
      nome: "Ana Lima",
    });
  });

  it("CONTROL: without the conversation that continues, the detail does not become a warning (the usual phrase remains)", () => {
    expect(avisoDaContinua(CODIGO_NUMERO_DE_OUTRO, { channel_session_id: SESSION })).toBeNull();

    expect(
      avisoDaContinua(CODIGO_NUMERO_DE_OUTRO, { conversa_que_continua: { id: "" } }),
    ).toBeNull();
  });

  it("CONTROL: another refusal (from another code) does not become a continuation warning", () => {
    expect(
      avisoDaContinua("janela_fechada", { conversa_que_continua: { id: NEW } }),
    ).toBeNull();
  });
});
