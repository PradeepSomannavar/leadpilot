import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { subscribe, billingKey, createOrganization as createOrg, createPlan as createPlano, errorFrom as errorDe, uuid, value as value } from "./cobranca-helpers";

const P = "c0b0000a-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const channel = (n: number) => uuid(P, 100 + n);
const PLAN_1 = uuid(P, 901);

type State = "STARTING" | "SCAN_QR_CODE" | "WORKING" | "STOPPED" | "FAILED";


function channelSocial(id: string, orgId: string, state: State): string {
  return `insert into public.channel_sessions
    (id, organization_id, provider, zernio_account_id, webhook_secret_encrypted, status)
    values ('${id}', '${orgId}', 'zernio_social', 'zac-${id.slice(-12)}', '\\x00'::bytea, '${state}')`;
}

function channelWaha(id: string, orgId: string, state: State, phone: string | null = null): string {
  return `insert into public.channel_sessions
    (id, organization_id, waha_session_name, webhook_secret_encrypted, status, phone_number)
    values ('${id}', '${orgId}', 'cob-${id.slice(-12)}', '\\x00'::bytea, '${state}',
            ${phone === null ? "null" : `'${phone}'`})`;
}

beforeAll(() => {
  createPlano({ id: PLAN_1, nome: "Um número conectado", maxCanais: 1 });
  for (let n = 1; n <= 5; n++) createOrg(org(n), `cob-isencao-waha-${n}`);
  billingKey("ligado");
});

describe("inv. 6d — the exemption for a vacancy without a number is from WAHA", () => {
  it("⭐ FAILED without provider number that is not WAHA continues to occupy the vacancy", () => {
    subscribe(org(1), PLAN_1);
    sql(`${channelSocial(channel(1), org(1), "FAILED")};`);

    expect(errorDe(`${channelWaha(channel(2), org(1), "STARTING")};`)).toContain("limite_do_plano:canais:1");
  });

  it("⭐ a dead line without a number from another provider is not exempt from the ceiling", () => {
    subscribe(org(2), PLAN_1);
    sql(`${channelWaha(channel(3), org(2), "WORKING", "5511900000013")};`);
    const e = errorDe(`${channelSocial(channel(4), org(2), "STOPPED")};`);
    expect(e).toContain("PT402");
    expect(e).toContain("limite_do_plano:canais:1");
  });

  it("⭐ reviving the dead social line does not involve the conference of those who do not occupy it (it already occupies it)", () => {
    subscribe(org(3), PLAN_1);
    sql(`${channelSocial(channel(5), org(3), "FAILED")};`);
    expect(
      errorDe(`set role service_role; select public.fn_vaga_ao_reviver_canal('${org(3)}', '${channel(5)}');`),
    ).toBe("");


    expect(value(`select status from public.channel_sessions where id = '${channel(5)}';`)).toBe("FAILED");
  });

  it("CONTROL: in WAHA, FAILED without number remains outside the account", () => {
    subscribe(org(4), PLAN_1);
    sql(`${channelWaha(channel(6), org(4), "FAILED")};`);
    expect(errorDe(`${channelWaha(channel(7), org(4), "STARTING")};`)).toBe("");
  });

  it("CONTROL: outside the ceiling, the dead social line enters normally", () => {
    subscribe(org(5), PLAN_1);
    expect(errorDe(`${channelSocial(channel(8), org(5), "FAILED")};`)).toBe("");
  });
});
