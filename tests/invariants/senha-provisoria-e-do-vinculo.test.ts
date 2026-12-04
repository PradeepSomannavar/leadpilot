import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_AGENT_B, GOV_ADMIN, GOV_ORG, seedGov, sql, writeCountAs } from "./gov-helpers";

function column(): { tipo: string; nulo: string; padrao: string | null } {
  const out = sql(`
    select data_type, is_nullable, column_default
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'user_organizations'
       and column_name = 'senha_provisoria';
  `);
  const [type, nulo, padrao] = out.split("|");
  return { tipo: type ?? "", nulo: nulo ?? "", padrao: padrao ?? null };
}

function valueOfBond(userId: string): string {
  return sql(`
    select senha_provisoria::text
      from public.user_organizations
     where user_id = '${userId}' and organization_id = '${GOV_ORG}';
  `);
}


function refusalOfSession(userId: string, dml: string): string | null {
  try {
    writeCountAs(userId, dml);
    return null;
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? String(err);
  }
}


function howServer(dml: string): void {
  sql(`set role service_role; ${dml};`);
}

beforeAll(() => {
  seedGov();
});

describe("temporary password on link (#3876)", () => {
  it("the column exists, it is boolean not null and the default is false", () => {
    const c = column();
    expect(c.tipo).toBe("boolean");
    expect(c.nulo).toBe("NO");
    expect(c.padrao).toBe("false");
  });

  it("every bond of the old path (invitation) is born without mandatory exchange", () => {

    const pending = sql(`
      select count(*) from public.user_organizations
       where organization_id = '${GOV_ORG}' and senha_provisoria;
    `);
    expect(pending).toBe("0");
  });

  it("member does not disable the gate itself via the API: RLS refuses", () => {

    sql(`
      update public.user_organizations set senha_provisoria = true
       where user_id = '${GOV_AGENT_A}' and organization_id = '${GOV_ORG}';
    `);
    expect(valueOfBond(GOV_AGENT_A)).toBe("true");


    const rows = writeCountAs(
      GOV_AGENT_A,
      `update public.user_organizations set senha_provisoria = false
        where user_id = '${GOV_AGENT_A}'`,
    );

    expect(rows).toBe(0);
    expect(valueOfBond(GOV_AGENT_A)).toBe("true");
  });

  it("organization admin does NOT turn off a member's tag: trigger refuses", () => {
    expect(valueOfBond(GOV_AGENT_A)).toBe("true");
    const error = refusalOfSession(
      GOV_ADMIN,
      `update public.user_organizations set senha_provisoria = false
        where user_id = '${GOV_AGENT_A}' and organization_id = '${GOV_ORG}'`,
    );
    expect(error).toMatch(/senha_provisoria_so_pelo_servidor/);
    expect(valueOfBond(GOV_AGENT_A)).toBe("true");
  });

  it("organization admin DOES NOT link a member's tag: trigger refuses", () => {
    expect(valueOfBond(GOV_AGENT_B)).toBe("false");
    const error = refusalOfSession(
      GOV_ADMIN,
      `update public.user_organizations set senha_provisoria = true
        where user_id = '${GOV_AGENT_B}' and organization_id = '${GOV_ORG}'`,
    );
    expect(error).toMatch(/senha_provisoria_so_pelo_servidor/);
    expect(valueOfBond(GOV_AGENT_B)).toBe("false");
  });

  it("the admin continues editing the rest of the link (the trigger only rejects the brand)", () => {
    const rows = writeCountAs(
      GOV_ADMIN,
      `update public.user_organizations set role = role
        where user_id = '${GOV_AGENT_B}' and organization_id = '${GOV_ORG}'`,
    );
    expect(rows).toBe(1);
  });

  it("the server (service role) turns the brand on and off — the route of creation and exchange", () => {
    howServer(`update public.user_organizations set senha_provisoria = true
      where user_id = '${GOV_AGENT_B}' and organization_id = '${GOV_ORG}'`);
    expect(valueOfBond(GOV_AGENT_B)).toBe("true");
    howServer(`update public.user_organizations set senha_provisoria = false
      where user_id = '${GOV_AGENT_B}' and organization_id = '${GOV_ORG}'`);
    expect(valueOfBond(GOV_AGENT_B)).toBe("false");
  });
});
