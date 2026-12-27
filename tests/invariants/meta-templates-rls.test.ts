import { describe, expect, it } from "vitest";

import { countAs, sql, writeCountAs } from "./gov-helpers";

const MT_ORG = "0088aaaa-0000-4000-8000-000000000001";
const MT_ORG_B = "0088bbbb-0000-4000-8000-000000000002";
const MT_MEMBER = "0088aaaa-1111-4000-8000-000000000001";
const MT_MEMBER_B = "0088bbbb-1111-4000-8000-000000000002";
const WABA = "waba-inv-0088";

function seed(): void {
  sql(`
    insert into auth.users (id, email) values
      ('${MT_MEMBER}', 'mt-member-a@invariant.test'),
      ('${MT_MEMBER_B}', 'mt-member-b@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${MT_ORG}', 'mt-inv-a', 'Meta Templates Inv A', 'MT Inv A'),
      ('${MT_ORG_B}', 'mt-inv-b', 'Meta Templates Inv B', 'MT Inv B')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MT_MEMBER}', '${MT_ORG}', 'manager', now()),
      ('${MT_MEMBER_B}', '${MT_ORG_B}', 'manager', now())
      on conflict do nothing;
  `);
}


function values(org: string, name: string, language: string, status = "APPROVED"): string {
  return `('${org}', '${WABA}', '${name}', '${language}', '${status}', '[]'::jsonb, 'hash-${name}-${language}')`;
}

const COLS = "(organization_id, waba_id, name, language, status, components, contract_hash)";

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {

    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("o INSERT passou — a trava não existe neste banco");
}

describe("0088 · Meta template mirror reaches clone", () => {
  it("the table is born with RLS turned on and the tenant policy", () => {
    seed();
    expect(sql(`select relrowsecurity from pg_class where relname = 'meta_templates'`)).toBe("t");
    expect(
      sql(`select policyname from pg_policies
            where schemaname = 'public' and tablename = 'meta_templates' and permissive = 'PERMISSIVE' order by 1`),
    ).toBe("tenant_isolation_meta_templates_all");
  });

  it("org member A writes to own org and reads back", () => {
    expect(
      writeCountAs(
        MT_MEMBER,
        `insert into public.meta_templates ${COLS} values ${values(MT_ORG, "pedido_confirmado", "pt_BR")}`,
      ),
    ).toBe(1);
    expect(
      countAs(
        MT_MEMBER,
        `select count(*) from public.meta_templates where organization_id = '${MT_ORG}';`,
      ),
    ).toBe(1);
  });

  it("member of org B DOES NOT see the template of org A", () => {
    expect(
      countAs(
        MT_MEMBER_B,
        `select count(*) from public.meta_templates where organization_id = '${MT_ORG}';`,
      ),
    ).toBe(0);
  });

  it("member of org B DOES NOT write WITH the organization_id of org A (the `with check` side)", () => {
    expect(
      writeCountAs(
        MT_MEMBER_B,
        `insert into public.meta_templates ${COLS} values ${values(MT_ORG, "invadido", "pt_BR")}`,
      ),
    ).toBe(0);


    expect(sql(`select count(*) from public.meta_templates where name = 'invadido'`)).toBe("0");
  });

  it("the SAME (org, waba, name, language) collides — otherwise the sync doubles each round", () => {
    const error = errorOf(() =>
      sql(
        `insert into public.meta_templates ${COLS} values ${values(MT_ORG, "pedido_confirmado", "pt_BR")};`,
      ),
    );
    expect(error).toContain("meta_templates_org_waba_name_lang_uniq");
  });

  it("the SAME name coexists in ANOTHER language — pt_BR and pt are different templates", () => {
    sql(
      `insert into public.meta_templates ${COLS} values ${values(MT_ORG, "pedido_confirmado", "pt")};`,
    );
    expect(
      sql(
        `select count(*) from public.meta_templates
          where organization_id = '${MT_ORG}' and name = 'pedido_confirmado'`,
      ),
    ).toBe("2");
  });

  it("status accepts value that the Meta has not yet invented — the absent CHECK is the decision", () => {
    sql(
      `insert into public.meta_templates ${COLS} values ${values(MT_ORG, "estado_futuro", "pt_BR", "LIMIT_EXCEEDED")};`,
    );
    expect(
      sql(`select status from public.meta_templates where name = 'estado_futuro'`),
    ).toBe("LIMIT_EXCEEDED");
  });
});
