import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { subscribe, billingKey, createOrganization as createOrg, createPlan as createPlano, errorFrom as errorDe, uuid } from "./cobranca-helpers";

const P = "c0b00008-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const channel = (n: number) => uuid(P, 100 + n);
const PLAN_1 = uuid(P, 901);

type State = "STARTING" | "SCAN_QR_CODE" | "WORKING" | "STOPPED" | "FAILED";

function insertionOfChannel(
  id: string,
  orgId: string,
  options: { estado?: State; telefone?: string | null; provider?: "waha" | "wacalls" } = {},
): string {
  const suffix = id.slice(-12);
  if (options.provider === "wacalls") {
    return `insert into public.channel_sessions
      (id, organization_id, provider, wacalls_session_id, webhook_secret_encrypted, status)
      values ('${id}', '${orgId}', 'wacalls', 'wac-${suffix}', '\\x00'::bytea, '${options.estado ?? "STARTING"}')`;
  }
  const phone = options.telefone ?? null;
  return `insert into public.channel_sessions
    (id, organization_id, waha_session_name, webhook_secret_encrypted, status, phone_number)
    values ('${id}', '${orgId}', 'cob-${suffix}', '\\x00'::bytea, '${options.estado ?? "STARTING"}',
            ${phone === null ? "null" : `'${phone}'`})`;
}


function occupied(orgId: string): number {
  return Number(
    sql(`select count(*) from public.channel_sessions
          where organization_id = '${orgId}'
            and archived_at is null
            and provider <> 'wacalls'
            and (phone_number is not null or status not in ('FAILED', 'STOPPED'));`),
  );
}

beforeAll(() => {
  createPlano({ id: PLAN_1, nome: "Um número conectado", maxCanais: 1 });
  for (let n = 1; n <= 8; n++) createOrg(org(n), `cob-sem-numero-${n}`);
  billingKey("ligado");
});

describe("inv. 6b — who occupies the plan number slot (#3416)", () => {
  it("⭐ FAILED without number (the QR that has expired) does not occupy: the next real number enters", () => {
    subscribe(org(1), PLAN_1);

    sql(`${insertionOfChannel(channel(1), org(1), { estado: "FAILED", telefone: null })};`);
    expect(occupied(org(1))).toBe(0);


    expect(errorDe(`${insertionOfChannel(channel(2), org(1), { estado: "STARTING" })};`)).toBe("");

    expect(errorDe(`${insertionOfChannel(channel(3), org(1), { estado: "WORKING", telefone: "5511900000003" })};`))
      .toContain("limite_do_plano:canais:1");
  });

  it("⭐ CONTROL: FAILED WITH number continues to occupy — the drop does not return the slot", () => {
    subscribe(org(2), PLAN_1);

    sql(`${insertionOfChannel(channel(4), org(2), { estado: "FAILED", telefone: "5511900000004" })};`);
    expect(occupied(org(2))).toBe(1);
    const e = errorDe(`${insertionOfChannel(channel(5), org(2), { estado: "WORKING", telefone: "5511900000005" })};`);
    expect(e).toContain("PT402");
    expect(e).toContain("limite_do_plano:canais:1");
  });

  it("CONTROL: CONNECTED occupies — and WORKING without number too (late mirror does not release space)", () => {
    subscribe(org(3), PLAN_1);
    sql(`${insertionOfChannel(channel(6), org(3), { estado: "WORKING", telefone: "5511900000006" })};`);
    expect(errorDe(`${insertionOfChannel(channel(7), org(3), { estado: "WORKING", telefone: "5511900000007" })};`))
      .toContain("PT402");

    subscribe(org(4), PLAN_1);
    sql(`${insertionOfChannel(channel(8), org(4), { estado: "WORKING", telefone: null })};`);
    expect(occupied(org(4))).toBe(1);
    expect(errorDe(`${insertionOfChannel(channel(9), org(4), { estado: "STARTING" })};`)).toContain("PT402");
  });

  it("connection in progress (STARTING/SCAN_QR_CODE) reserves the spot — otherwise the ceiling would disappear during pairing", () => {
    subscribe(org(5), PLAN_1);
    sql(`${insertionOfChannel(channel(10), org(5), { estado: "SCAN_QR_CODE", telefone: null })};`);
    expect(occupied(org(5))).toBe(1);
    expect(errorDe(`${insertionOfChannel(channel(11), org(5), { estado: "STARTING" })};`)).toContain("PT402");
  });

  it("org already at the ceiling: the dead line without a number is not refused (no vacancy is charged if it is not occupied)", () => {
    subscribe(org(6), PLAN_1);
    sql(`${insertionOfChannel(channel(12), org(6), { estado: "WORKING", telefone: "5511900000012" })};`);


    expect(errorDe(`${insertionOfChannel(channel(13), org(6), { estado: "FAILED", telefone: null })};`)).toBe("");
    expect(occupied(org(6))).toBe(1);
    expect(errorDe(`${insertionOfChannel(channel(14), org(6), { estado: "STOPPED", telefone: null })};`)).toBe("");
    expect(errorDe(`${insertionOfChannel(channel(15), org(6), { estado: "WORKING", telefone: "5511900000015" })};`))
      .toContain("PT402");
  });

  it("session that LOSES the number in FAILED releases the vacancy; `wacalls` and archived remain outside", () => {
    subscribe(org(7), PLAN_1);
    sql(`${insertionOfChannel(channel(16), org(7), { estado: "WORKING", telefone: "5511900000016" })};`);
    expect(errorDe(`${insertionOfChannel(channel(17), org(7), { estado: "STARTING" })};`)).toContain("PT402");
    sql(`update public.channel_sessions set phone_number = null, status = 'FAILED' where id = '${channel(16)}';`);
    expect(occupied(org(7))).toBe(0);
    expect(errorDe(`${insertionOfChannel(channel(18), org(7), { estado: "STARTING" })};`)).toBe("");
  });

  it("the `wacalls` exception and archiving continue to apply to the dead line without a number", () => {
    subscribe(org(8), PLAN_1);
    expect(errorDe(`${insertionOfChannel(channel(19), org(8), { estado: "FAILED", provider: "wacalls" })};`)).toBe("");
    sql(`${insertionOfChannel(channel(20), org(8), { estado: "WORKING", telefone: "5511900000020" })};`);
    sql(`update public.channel_sessions set archived_at = now() where id = '${channel(20)}';`);
    expect(errorDe(`${insertionOfChannel(channel(21), org(8), { estado: "WORKING", telefone: "5511900000021" })};`)).toBe("");
    expect(occupied(org(8))).toBe(1);
  });
});
