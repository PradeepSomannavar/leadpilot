import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "26400000-0000-4000-8000-000000000001";
const CAMP = "26400000-0000-4000-8000-000000000002";


function id(n: number): string {
  return `26400000-1111-4000-8000-${String(n).padStart(12, "0")}`;
}

function account(query: string): number {
  return Number(lastLine(sql(query)));
}

interface Candidate {
  id: string;

  idadeDias: number;
  status?: string;

  tentativaDias?: number | null;

  suprimido?: boolean;
  placeId?: string;
}

function seed(opts: Candidate): void {
  const status = opts.status ?? "new";
  const attempt =
    opts.tentativaDias === null || opts.tentativaDias === undefined
      ? "null"
      : `now() - interval '${opts.tentativaDias} days'`;
  const suppression = opts.suprimido
    ? `extensions.gen_random_bytes(32)`
    : "null";
  sql(`
    insert into prospecting_candidates (
      id, organization_id, campaign_id, place_id, phone, data, status,
      attempted_at, created_at, suppression_salt
    ) values (
      '${opts.id}', '${ORG}', '${CAMP}',
      '${opts.placeId ?? `lugar-${opts.id}`}',
      '+55419${opts.id.slice(-8)}',
      '{"name":"Pessoa Teste","address":"Rua X"}'::jsonb,
      '${status}',
      ${attempt},
      now() - interval '${opts.idadeDias} days',
      ${suppression}
    );
  `);
}

beforeEach(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'org-prospeccao-1313', 'Org Prospeccao LTDA', 'Org Prospeccao')
      on conflict (id) do nothing;
    insert into prospecting_campaigns (id, organization_id, request_id, name, search)
      values ('${CAMP}', '${ORG}', '${id(900)}', 'Campanha da Poda', '{}'::jsonb)
      on conflict (id) do nothing;
    delete from prospecting_candidates where organization_id = '${ORG}';
  `);
});

describe("fn_expurgar_prospeccao_vencida — the deadline that the declaration promised", () => {
  it("1. never contacted and expired (400d) is removed", () => {
    seed({ id: id(1), idadeDias: 400, tentativaDias: null });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(1);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(1)}'`)).toBe(0);
  });

  it("2. recent candidate remains", () => {
    seed({ id: id(2), idadeDias: 10, tentativaDias: null });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(0);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(2)}'`)).toBe(1);
  });

  it("3. the clock counts from the ATTEMPT when there was: 400d line contacted yesterday remains", () => {
    seed({ id: id(3), idadeDias: 400, tentativaDias: 1, status: "sent" });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(0);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(3)}'`)).toBe(1);

    seed({ id: id(4), idadeDias: 400, tentativaDias: 400, status: "sent" });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(1);
  });

  it("4. queued and sending remain very old (live work)", () => {
    seed({ id: id(5), idadeDias: 400, tentativaDias: 400, status: "queued" });
    seed({ id: id(6), idadeDias: 400, tentativaDias: null, status: "sending" });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(0);
    expect(account(`select count(*) from prospecting_candidates where organization_id = '${ORG}'`)).toBe(2);
  });

  it("5. the tombstone with suppression_* remains very old", () => {


    seed({ id: id(7), idadeDias: 900, tentativaDias: null, status: "skipped", suprimido: true });
    seed({ id: id(8), idadeDias: 900, tentativaDias: null });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(1);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(7)}'`)).toBe(1);
    expect(
      account(
        `select count(*) from prospecting_candidates where id = '${id(7)}' and suppression_salt is not null`,
      ),
    ).toBe(1);
  });

  it("6. after pruning, the trigger still bars the reimport of the deleted person", () => {
    const salt = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
    sql(`
      insert into prospecting_candidates (
        id, organization_id, campaign_id, place_id, data, status,
        created_at, suppression_salt, suppression_place
      ) values (
        '${id(10)}', '${ORG}', '${CAMP}', 'redacted:${id(10)}',
        '{"name":"[anonimizado]"}'::jsonb, 'skipped',
        now() - interval '900 days',
        decode('${salt}', 'hex'),
        extensions.hmac(convert_to('lugar-exato-da-pessoa', 'UTF8'), decode('${salt}', 'hex'), 'sha256')
      );
    `);
    seed({ id: id(11), idadeDias: 500, tentativaDias: null });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(1);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(10)}'`)).toBe(1);


    sql(`
      insert into prospecting_candidates (
        id, organization_id, campaign_id, place_id, data
      ) values (
        '${id(12)}', '${ORG}', '${CAMP}', 'lugar-exato-da-pessoa',
        '{"name":"Reimportada"}'::jsonb
      );
    `);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(12)}'`)).toBe(0);
    expect(
      account(`select count(*) from prospecting_candidates where place_id = 'lugar-exato-da-pessoa'`),
    ).toBe(0);
  });

  it("7a. the floor lives in the BODY: asking for 1 day applies 90, and the 89d line is", () => {
    seed({ id: id(13), idadeDias: 89, tentativaDias: null });
    seed({ id: id(14), idadeDias: 91, tentativaDias: null });
    expect(account("select public.fn_expurgar_prospeccao_vencida(1, 1000)")).toBe(1);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(13)}'`)).toBe(1);
    expect(account(`select count(*) from prospecting_candidates where id = '${id(14)}'`)).toBe(0);
  });

  it("7b. the lot is cut at the limit: 3 winners with p_limite=2 return 2 and 1 remains", () => {
    seed({ id: id(15), idadeDias: 500, tentativaDias: null });
    seed({ id: id(16), idadeDias: 501, tentativaDias: null });
    seed({ id: id(17), idadeDias: 502, tentativaDias: null });
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 2)")).toBe(2);
    expect(account(`select count(*) from prospecting_candidates where organization_id = '${ORG}'`)).toBe(1);
    expect(account("select public.fn_expurgar_prospeccao_vencida(365, 1000)")).toBe(1);
  });
});

describe("fn_expurgar_prospeccao_vencida — the privilege, measured", () => {
  it("anon and authenticated are left WITHOUT execute; service_role has it", () => {
    for (const role of ["public", "anon", "authenticated"]) {
      expect(
        sql(
          `select has_function_privilege('${role}', 'public.fn_expurgar_prospeccao_vencida(int,int)', 'EXECUTE')`,
        ).trim(),
        `papel ${role} não deveria ter EXECUTE`,
      ).toBe("f");
    }
    expect(
      sql(
        `select has_function_privilege('service_role', 'public.fn_expurgar_prospeccao_vencida(int,int)', 'EXECUTE')`,
      ).trim(),
    ).toBe("t");
  });
});
