import { beforeAll, describe, expect, it } from "vitest";

import { MESSAGE_PROVIDERS } from "@/lib/channels/capabilities";

import { sql } from "./gov-helpers";
import {
  isAnySessionWaitingForAdvisoryLock, subscribe, occupiedChannels, billingKey, race, createOrganization as createOrg, createPlan as createPlano, errorFrom as errorDe,
  channelInsert, session as session, uuid,
} from "./cobranca-helpers";

const P = "c0b00005-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const channel = (n: number) => uuid(P, 100 + n);
const PLAN_1 = uuid(P, 901);
const PLAN_5 = uuid(P, 902);
const PLANOWITHOUTTETO = uuid(P, 903);

beforeAll(() => {
  createPlano({ id: PLAN_1, nome: "One number", maxCanais: 1 });
  createPlano({ id: PLAN_5, nome: "Cinco números", maxCanais: 5 });
  createPlano({ id: PLANOWITHOUTTETO, nome: "Sem teto" });
  for (let n = 1; n <= 10; n++) createOrg(org(n), `cob-canais-${n}`);
  billingKey("ligado");
});

describe("inv. 6 — message channels", () => {
  it("⭐ ceiling 1: the second number is PT402 with the message that the app reads; voice (wacalls) do not count", () => {
    subscribe(org(1), PLAN_1);
    sql(`${channelInsert(channel(1), org(1))};`);
    const e = errorDe(`${channelInsert(channel(2), org(1))};`);
    expect(e).toContain("PT402");

    expect(e).toContain("limite_do_plano:canais:1");
    expect(e).toContain(`"recurso": "canais"`);
    expect(e).toContain(`"limite": 1`);
    expect(errorDe(`${channelInsert(channel(3), org(1), "wacalls")};`)).toBe("");
    expect(occupiedChannels(org(1))).toBe(1);
  });

  it("filing releases the vacancy; unarchiving above the ceiling is refused", () => {
    subscribe(org(2), PLAN_1);
    sql(`${channelInsert(channel(4), org(2))};`);
    sql(`update public.channel_sessions set archived_at = now() where id = '${channel(4)}';`);
    sql(`${channelInsert(channel(5), org(2))};`);
    expect(errorDe(`update public.channel_sessions set archived_at = null where id = '${channel(4)}';`)).toContain("PT402");
    expect(occupiedChannels(org(2))).toBe(1);
  });

  it("⭐ rewrite archived_at = null on an ALREADY active channel, with a full plan, pass (reconnection)", () => {
    subscribe(org(10), PLAN_1);
    sql(`${channelInsert(channel(21), org(10))};`);
    expect(errorDe(`update public.channel_sessions set archived_at = null, provider = 'waha' where id = '${channel(21)}';`)).toBe("");
    expect(occupiedChannels(org(10))).toBe(1);
  });

  it("changing a voice channel for message above the ceiling is refused", () => {
    subscribe(org(3), PLAN_1);
    sql(`${channelInsert(channel(6), org(3))};`);
    sql(`${channelInsert(channel(7), org(3), "wacalls")};`);
    expect(errorDe(`update public.channel_sessions set provider = 'waha', waha_session_name = 'cob-troca-${channel(7).slice(-12)}'
                    where id = '${channel(7)}';`)).toContain("PT402");
  });

  it("changing the organization of a channel counts in the destination", () => {
    subscribe(org(4), PLAN_1);
    sql(`${channelInsert(channel(8), org(4))};`);
    sql(`${channelInsert(channel(9), org(5))};`);
    expect(errorDe(`update public.channel_sessions set organization_id = '${org(4)}' where id = '${channel(9)}';`)).toContain("PT402");
  });

  it("⭐ two connections at the same time with a vacancy: exactly one passes", async () => {
    subscribe(org(6), PLAN_1);
    const [first, second] = await race(channelInsert(channel(10), org(6)), channelInsert(channel(11), org(6)));
    expect(first.ok, first.saida).toBe(true);
    expect(second.ok, "a segunda entrou junto: a trava consultiva sumiu").toBe(false);
    expect(second.saida).toContain("PT402");
    expect(occupiedChannels(org(6))).toBe(1);
  });

  it("⭐ the lock is the SAME as fn_reserve_channel_connection: with the reservation in progress, the insertion waits", async () => {
    subscribe(org(7), PLAN_5);
    const reservation = session(`begin; select pg_advisory_xact_lock(hashtextextended('${org(7)}'::text, 2281)); select pg_sleep(2); commit;`);
    await new Promise((r) => setTimeout(r, 400));
    const insertion = session(`${channelInsert(channel(12), org(7))};`);
    expect(await isAnySessionWaitingForAdvisoryLock(), "a inserção não esperou a trava da reserva").toBe(true);
    const [r, i] = await Promise.all([reservation, insertion]);
    expect(r.ok, r.saida).toBe(true);
    expect(i.ok, i.saida).toBe(true);
    expect(occupiedChannels(org(7))).toBe(1);
    for (const fn of ["public.fn_reserve_channel_connection(uuid,uuid,text,text,boolean)", "public.fn_trava_canais_do_plano()"]) {
      expect(sql(`select pg_get_functiondef('${fn}'::regprocedure);`), fn).toMatch(/hashtextextended\([^)]*,\s*2281\)/);
    }
  });

  it("no cap with key off/absent, exempt org or no cap plan; above the ceiling, it just doesn't grow", () => {
    subscribe(org(8), PLAN_1);
    sql(`${channelInsert(channel(13), org(8))};`);
    try {
      billingKey("desligado");
      sql(`${channelInsert(channel(14), org(8))};`);
      billingKey("ausente");
      sql(`${channelInsert(channel(15), org(8))};`);
    } finally {
      billingKey("ligado");
    }
    expect(occupiedChannels(org(8))).toBe(3);
    expect(errorDe(`update public.channel_sessions set archived_at = null where id = '${channel(13)}';`)).toBe("");
    expect(errorDe(`${channelInsert(channel(16), org(8))};`)).toContain("PT402");
    sql(`${channelInsert(channel(17), org(5))}; ${channelInsert(channel(18), org(5))};`);
    subscribe(org(9), PLANOWITHOUTTETO);
    sql(`${channelInsert(channel(19), org(9))}; ${channelInsert(channel(20), org(9))};`);
    expect(occupiedChannels(org(9))).toBe(2);
  });

  it("the count is that of MESSAGE channels: provider CHECK minus wacalls = MESSAGE_PROVIDERS", () => {
    const def = sql(`select pg_get_constraintdef(oid) from pg_constraint where conname = 'channel_sessions_provider_check';`);
    const ofDatabase = [...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!).filter((p) => p !== "wacalls").sort();
    expect(ofDatabase.length).toBeGreaterThan(0);
    expect(ofDatabase).toEqual([...MESSAGE_PROVIDERS].sort());
  });
});
