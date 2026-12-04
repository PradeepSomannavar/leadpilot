import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const USER = "dddddddd-0707-4000-8000-000000000001";
const OTHER = "dddddddd-0707-4000-8000-000000000002";
const FACTOR = "dddddddd-0707-4000-8000-0000000000f1";
const SESSION = "dddddddd-0707-4000-8000-0000000000a1";
const OTHERSESSION = "dddddddd-0707-4000-8000-0000000000a2";

function user(body: string, session = SESSION, aal = "aal1", role = "authenticated"): string {
  const claims = JSON.stringify({ sub: USER, session_id: session, aal });
  return sql(`
    begin;
    set local role ${role};
    select set_config('request.jwt.claims', '${claims}', true);
    ${body}
    rollback;
  `);
}

const provada = (session = SESSION, aal = "aal1") =>
  user("select public.fn_session_mfa_proven();", session, aal)
    .split("\n")
    .filter((l) => l === "t" || l === "f")
    .pop();

function trust(userId: string, session: string, expires: string) {
  sql(`
    delete from public.mfa_trusted_devices where user_id in ('${USER}','${OTHER}');
    insert into public.mfa_trusted_devices (user_id, factor_id, token_hash, session_id, expires_at)
    values ('${userId}', '${FACTOR}', md5(random()::text), '${session}', ${expires});
  `);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER}', 'confiavel-0707@example.test'), ('${OTHER}', 'outro-0707@example.test')
    on conflict (id) do nothing;
    insert into auth.mfa_factors (id, user_id, status, factor_type)
    values ('${FACTOR}', '${USER}', 'verified', 'totp') on conflict (id) do nothing;
    delete from public.mfa_trusted_devices where user_id in ('${USER}','${OTHER}');
  `);
});

describe("0747 — MFA trusted device", () => {
  it("authenticated DOES NOT read or write the table (otherwise it would do without the code alone)", () => {
    const attempt = (stmt: string) =>
      user(`
        do $$ begin ${stmt}; raise notice 'passou';
        exception when insufficient_privilege then raise exception 'negado'; end $$;
      `);
    for (const stmt of [
      `perform 1 from public.mfa_trusted_devices`,
      `insert into public.mfa_trusted_devices (user_id, factor_id, token_hash, session_id, expires_at)
         values ('${USER}', '${FACTOR}', 'x', '${SESSION}', now() + interval '1 day')`,
    ]) {
      expect(() => attempt(stmt)).toThrow(/negado/);
    }
  });

  it("CONTROL: aal1 session with factor, no confidence, not proven; aal2 is", () => {
    sql(`delete from public.mfa_trusted_devices where user_id = '${USER}';`);
    expect(provada()).toBe("f");
    expect(provada(SESSION, "aal2")).toBe("t");
  });

  it("valid trust proves the session TIED to it — and only it", () => {
    trust(USER, SESSION, "now() + interval '30 days'");
    expect(provada()).toBe("t");
    expect(provada(OTHERSESSION)).toBe("f");
  });

  it("factor removed (by ANY route) kills confidence — even with the line standing", () => {
    trust(USER, SESSION, "now() + interval '30 days'");
    sql(`update auth.mfa_factors set status = 'unverified' where id = '${FACTOR}';`);
    try {


      sql(`insert into auth.mfa_factors (id, user_id, status, factor_type)
           values ('dddddddd-0707-4000-8000-0000000000f2', '${USER}', 'verified', 'totp');`);
      expect(provada()).toBe("f");
    } finally {
      sql(`delete from auth.mfa_factors where id = 'dddddddd-0707-4000-8000-0000000000f2';
           update auth.mfa_factors set status = 'verified' where id = '${FACTOR}';`);
    }
  });

  it("expired trust proves nothing", () => {
    trust(USER, SESSION, "now() - interval '1 second'");
    expect(provada()).toBe("f");
  });

  it("ANOTHER person's confidence in the same session does not prove mine", () => {
    trust(OTHER, SESSION, "now() + interval '30 days'");
    expect(provada()).toBe("f");
  });

  it("the app may ask (authenticated executes); the anon key does not", () => {
    expect(
      sql(`select has_function_privilege('authenticated', 'public.fn_session_mfa_proven()', 'EXECUTE'),
                  has_function_privilege('anon', 'public.fn_session_mfa_proven()', 'EXECUTE');`),
    ).toBe("t|f");
  });
});
