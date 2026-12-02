import { beforeAll, describe, expect, it } from "vitest";

import { GOV_VIEWER, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";

const HASH = `'\\x${"ab".repeat(32)}'::bytea`;


function attemptOperation(role: "anon" | "authenticated", aal: "aal1" | "aal2" | null, dml: string): string | null {
  const claims = aal ? `{"sub":"${GOV_VIEWER}","role":"authenticated","aal":"${aal}"}` : `{"role":"anon"}`;
  try {
    sql(`
      begin;
      set local role ${role};
      select set_config('request.jwt.claims', '${claims}', true) is not null;
      ${dml};
      rollback;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

const WRITES = {
  insert: `insert into public.user_recovery_codes (user_id, code_hash) values ('${GOV_VIEWER}', ${HASH})`,
  update: `update public.user_recovery_codes set used_at = now() where user_id = '${GOV_VIEWER}'`,
  delete: `delete from public.user_recovery_codes where user_id = '${GOV_VIEWER}'`,
  select: `select count(*) from public.user_recovery_codes where user_id = '${GOV_VIEWER}'`,
};

beforeAll(() => {
  seedGov();
});

describe("0755 — user_recovery_codes only by server", () => {
  for (const aal of ["aal1", "aal2"] as const) {
    for (const [op, dml] of Object.entries(WRITES)) {
      it(`the user himself (session ${aal}) does not do ${op} — 42501`, () => {
        const error = attemptOperation("authenticated", aal, dml);
        expect(error, `authenticated ${aal} fez ${op} sem erro`).not.toBeNull();
        expect(error).toContain("permission denied");
      });
    }
  }

  for (const [op, dml] of Object.entries(WRITES)) {
    it(`anon doesn't do ${op} — 42501`, () => {
      const error = attemptOperation("anon", null, dml);
      expect(error, `anon fez ${op} sem erro`).not.toBeNull();
      expect(error).toContain("permission denied");
    });
  }

  it("no table policy opens writing", () => {
    const open = sql(`
      select coalesce(string_agg(policyname || ':' || cmd, ','), '') from pg_policies
       where schemaname = 'public' and tablename = 'user_recovery_codes'
         and cmd in ('ALL', 'INSERT', 'UPDATE', 'DELETE');`);
    expect(open).toBe("");
  });

  it("POSITIVE CONTROL: service_role swaps the set and marks a code as used", () => {
    const output = sql(`
      begin;
      set local role service_role;
      delete from public.user_recovery_codes where user_id = '${GOV_VIEWER}';
      insert into public.user_recovery_codes (user_id, code_hash) values ('${GOV_VIEWER}', ${HASH});
      update public.user_recovery_codes set used_at = now(), used_ip = '127.0.0.1'
       where user_id = '${GOV_VIEWER}' and code_hash = ${HASH} and used_at is null;
      select 'USADOS:' || count(*) from public.user_recovery_codes
       where user_id = '${GOV_VIEWER}' and used_at is not null;
      rollback;`);
    expect(output).toContain("USADOS:1");
  });
});
