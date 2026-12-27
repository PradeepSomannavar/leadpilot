
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lastLine, sql } from "./gov-helpers";

const ORG_1 = "eeeeeeee-7000-4000-8000-000000000001";
const ORG_2 = "eeeeeeee-7000-4000-8000-000000000002";
const OWNER = "eeeeeeee-7111-4000-8000-000000000001";
const MANAGER_1 = "eeeeeeee-7111-4000-8000-000000000002";
const MANAGER_2 = "eeeeeeee-7111-4000-8000-000000000003";
const C_1 = "eeeeeeee-7333-4000-8000-000000000001";
const C_2 = "eeeeeeee-7333-4000-8000-000000000002";

function rpc(user: string, org: string, contact: string, owner: string): string {
  try {
    sql(`set role service_role;
         select public.fn_definir_carteira_do_cliente('${org}', '${user}', '${contact}', '${owner}', 'manual');`);
    return "";
  } catch (err) {
    return ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
  }
}

describe("customer wallet (#2591) — owner isolation and exclusion", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values ('${OWNER}','s-d@x.test'),('${MANAGER_1}','s-g1@x.test'),('${MANAGER_2}','s-g2@x.test') on conflict (id) do nothing;
      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG_1}','sonda-c1','S1','S1'),('${ORG_2}','sonda-c2','S2','S2') on conflict (id) do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${OWNER}','${ORG_1}','agent',now()),('${MANAGER_1}','${ORG_1}','manager',now()),('${MANAGER_2}','${ORG_2}','manager',now())
        on conflict (user_id, organization_id) do nothing;
      insert into public.contacts (id, organization_id, display_name) values ('${C_1}','${ORG_1}','c1'),('${C_2}','${ORG_2}','c2') on conflict (id) do nothing;
    `);
  });
  afterAll(() => {
    sql(`delete from public.user_organizations where organization_id in ('${ORG_1}','${ORG_2}');
         delete from public.contacts where organization_id in ('${ORG_1}','${ORG_2}');
         delete from public.organizations where id in ('${ORG_1}','${ORG_2}');
         delete from auth.users where id in ('${OWNER}','${MANAGER_1}','${MANAGER_2}');`);
  });

  it("2 tenants: ORG2 manager does not put ORG1 contact in the portfolio, neither with p_org=ORG1 nor with p_org=ORG2", () => {
    expect(rpc(MANAGER_2, ORG_1, C_1, OWNER)).toContain("carteira_permissao_negada");
    expect(rpc(MANAGER_2, ORG_2, C_1, OWNER)).toContain("carteira_contato_de_outra_organizacao");
    expect(rpc(MANAGER_2, ORG_2, C_2, OWNER)).toContain("carteira_dono_invalido");
    expect(lastLine(sql(`select coalesce(carteira_user_id::text,'NULL') from public.contacts where id='${C_1}';`))).toBe("NULL");
  });

  it("the session does not call the port directly: only the server, after the route's requireRole", () => {
    let error = "";
    try {
      sql(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${MANAGER_1}"}', false);
           select public.fn_definir_carteira_do_cliente('${ORG_1}', '${MANAGER_1}', '${C_1}', '${OWNER}', 'manual');`);
    } catch (err) {
      error = ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
    }
    expect(error).toContain("permission denied for function fn_definir_carteira_do_cliente");
    expect(lastLine(sql(`select coalesce(carteira_user_id::text,'NULL') from public.contacts where id='${C_1}';`))).toBe("NULL");
  });

  it("deleting the owner's login (on delete set null) returns the customer to the normal flow", () => {
    expect(rpc(MANAGER_1, ORG_1, C_1, OWNER)).toBe("");
    sql(`delete from public.user_organizations where user_id='${OWNER}';`);
    let error = "";
    try { sql(`delete from auth.users where id='${OWNER}';`); }
    catch (err) { error = ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " "); }
    expect(error).toBe("");
    expect(lastLine(sql(`select coalesce(carteira_user_id::text,'NULL') from public.contacts where id='${C_1}';`))).toBe("NULL");
  });
});
