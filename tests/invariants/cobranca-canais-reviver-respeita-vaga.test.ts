import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { assinar, chaveDeCobranca, criarOrg as createOrg, criarPlano as createPlano, criarUsuarios as createUsuarios, erroDe as errorDe, uuid, valor as value } from "./cobranca-helpers";

const P = "c0b00009-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const channel = (n: number) => uuid(P, 100 + n);
const ADMIN = uuid(P, 800);
const PLAN_1 = uuid(P, 901);

type State = "STARTING" | "SCAN_QR_CODE" | "WORKING" | "STOPPED" | "FAILED";

function insertionOfChannel(
  id: string,
  orgId: string,
  options: { estado: State; telefone?: string | null; onboarding?: boolean },
): string {
  const phone = options.telefone ?? null;
  const metadata = options.onboarding ? `'{"onboarding":true}'::jsonb` : "default";
  return `insert into public.channel_sessions
    (id, organization_id, waha_session_name, webhook_secret_encrypted, status, phone_number, metadata)
    values ('${id}', '${orgId}', 'rev-${id.slice(-12)}', '\\x00'::bytea, '${options.estado}',
            ${phone === null ? "null" : `'${phone}'`}, ${metadata})`;
}

function statusOf(id: string): string {
  return value(`select status from public.channel_sessions where id = '${id}';`);
}


function reviver(orgId: string, id: string): string {
  return errorDe(`set role service_role; select public.fn_vaga_ao_reviver_canal('${orgId}', '${id}');`);
}


function reserve(orgId: string, key: string, onboarding: boolean): string {
  return `set role authenticated;
select set_config('request.jwt.claims', '{"sub":"${ADMIN}","role":"authenticated","aal":"aal1"}', false);
select public.fn_reserve_channel_connection('${orgId}', '${key}', '${"a".repeat(64)}', null, ${onboarding});`;
}

beforeAll(() => {
  createPlano({ id: PLAN_1, nome: "Um número conectado", maxCanais: 1 });
  createUsuarios([[ADMIN, "reviver-vaga@invariant.test"]]);
  for (let n = 1; n <= 6; n++) {
    createOrg(org(n), `cob-reviver-${n}`);
    sql(`insert into public.user_organizations (organization_id, user_id, role, accepted_at)
           values ('${org(n)}', '${ADMIN}', 'admin', now()) on conflict do nothing;`);
    assinar(org(n), PLAN_1);
  }
  chaveDeCobranca("ligado");
});

describe("inv. 6c — reviving the dead line without a number confers the vacancy (9036)", () => {
  it("⭐ Reconnect: with the vacancy taken by another number, PT402 — and the line remains dead", () => {
    sql(`${insertionOfChannel(channel(1), org(1), { estado: "FAILED" })};
         ${insertionOfChannel(channel(2), org(1), { estado: "WORKING", telefone: "5511910000002" })};`);
    const e = reviver(org(1), channel(1));
    expect(e).toContain("PT402");
    expect(e).toContain("limite_do_plano:canais:1");
    expect(statusOf(channel(1))).toBe("FAILED");
  });

  it("⭐ Reconnect with a free place: the place is TAKEN immediately, and the next creation is already rejected", () => {
    sql(`${insertionOfChannel(channel(3), org(2), { estado: "FAILED" })};`);
    expect(reviver(org(2), channel(3))).toBe("");
    expect(statusOf(channel(3))).toBe("STARTING");
    expect(errorDe(`${insertionOfChannel(channel(4), org(2), { estado: "WORKING", telefone: "5511910000004" })};`))
      .toContain("limite_do_plano:canais:1");
  });

  it("CONTROL: dropped paired number reconnects just above ceiling — conference doesn't see it", () => {
    sql(`${insertionOfChannel(channel(5), org(3), { estado: "FAILED", telefone: "5511910000005" })};`);
    try {
      chaveDeCobranca("desligado");
      sql(`${insertionOfChannel(channel(6), org(3), { estado: "WORKING", telefone: "5511910000006" })};`);
    } finally {
      chaveDeCobranca("ligado");
    }
    expect(reviver(org(3), channel(5))).toBe("");

    expect(statusOf(channel(5))).toBe("FAILED");
  });

  it("⭐ onboarding reservation that REUSEs the dead line: PT402 with the vacancy taken", () => {
    sql(`${insertionOfChannel(channel(7), org(4), { estado: "FAILED", onboarding: true })};
         ${insertionOfChannel(channel(8), org(4), { estado: "WORKING", telefone: "5511910000008" })};`);
    const e = errorDe(reserve(org(4), uuid(P, 704), true));
    expect(e).toContain("limite_do_plano:canais:1");
    expect(statusOf(channel(7))).toBe("FAILED");
  });

  it("⭐ reservation resumed by receipt: the line that died without a number does not return without a space", () => {
    const key = uuid(P, 705);
    const first = JSON.parse(value(reserve(org(5), key, false))) as {
      channel: { id: string };
      receipt_id: string;
      lease_token: string;
    };
    sql(`select public.fn_finish_channel_connection('${org(5)}', '${first.receipt_id}', '${first.lease_token}',
           'FAILED', 'connection_repair_required');`);
    expect(statusOf(first.channel.id)).toBe("FAILED");

    sql(`${insertionOfChannel(channel(9), org(5), { estado: "WORKING", telefone: "5511910000009" })};`);
    const e = errorDe(reserve(org(5), key, false));
    expect(e).toContain("limite_do_plano:canais:1");
    expect(statusOf(first.channel.id)).toBe("FAILED");
  });

  it("the reservation with free space remains the same, and the function is not RPC for those who are logged in", () => {
    const r = JSON.parse(value(reserve(org(6), uuid(P, 706), false))) as { channel: { status: string } };
    expect(r.channel.status).toBe("STARTING");
    for (const role of ["anon", "authenticated"]) {
      expect(
        value(`select has_function_privilege('${role}', 'public.fn_vaga_ao_reviver_canal(uuid,uuid)', 'execute');`),
        role,
      ).toBe("f");
    }
    expect(
      sql(`select pg_get_functiondef('public.fn_reserve_channel_connection(uuid,uuid,text,text,boolean)'::regprocedure);`),
    ).toContain("fn_vaga_ao_reviver_canal(p_org,channel.id)");
  });
});
