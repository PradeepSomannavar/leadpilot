import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: query, encoding: "utf8" },
  ).trim();
}

function firstRow(output: string): string {
  const first = output.split("\n").map((l) => l.trim()).filter(Boolean)[0];
  if (first === undefined) throw new Error(`o comando não devolveu nada: ${output}`);
  return first;
}


function orgNew(brand: string): string {
  return firstRow(sql(`
    insert into organizations (slug, legal_name, display_name)
    values ('${brand}', '${brand} LTDA', '${brand}')
    returning id;`));
}

let semente = 0;

function member(orgId: string, role: string, repealed: boolean): string {
  semente += 1;
  const id = firstRow(sql(`select gen_random_uuid();`));
  sql(`insert into auth.users (id, email)
       values ('${id}', 'tipo-dono-${semente}@invariant.test') on conflict (id) do nothing;`);
  return firstRow(sql(`
    insert into user_organizations (user_id, organization_id, role, revoked_at)
    values ('${id}', '${orgId}', '${role}', ${repealed ? "now()" : "null"})
    returning user_id;`));
}

function withoutOwner(orgId: string): number {
  return Number(
    firstRow(sql(`select count(*) from calendar_event_types
          where organization_id = '${orgId}' and default_owner_user_id is null;`)),
  );
}

describe("seeded type gains owner when the first active member arrives", () => {
  it("CONTROL: new org is born WITH types (otherwise all cases measure emptiness)", () => {


    const org = orgNew("ctrl-piso");
    const total = Number(sql(`select count(*) from calendar_event_types where organization_id='${org}';`));
    expect(total, "a org nova não recebeu tipo nenhum — o seed quebrou").toBeGreaterThan(0);
  });

  it("1. new org, without member: types are left WITHOUT an owner", () => {


    const org = orgNew("c1-sem-membro");
    expect(withoutOwner(org)).toBeGreaterThan(0);
  });

  it("2. first ACTIVE member adopts all orphans", () => {
    const org = orgNew("c2-primeiro");
    expect(withoutOwner(org)).toBeGreaterThan(0);
    member(org, "admin", false);
    expect(withoutOwner(org), "o primeiro membro ativo não adotou os tipos").toBe(0);
  });

  it("3. second member DOES NOT undo what the operator reset on purpose", () => {
    const org = orgNew("c3-segundo");
    member(org, "admin", false);
    sql(`update calendar_event_types set default_owner_user_id = null
          where organization_id = '${org}';`);
    member(org, "agent", false);
    expect(
      withoutOwner(org),
      "o segundo membro readotou tipos que o operador zerou — a adoção não pode ser um laço",
    ).toBeGreaterThan(0);
  });

  it("4. REVOKED member does not become an owner", () => {


    const org = orgNew("c4-revogado");
    member(org, "admin", true);
    expect(withoutOwner(org), "um membro já revogado virou dono da agenda").toBeGreaterThan(0);
  });

  it("5. asset that enters AFTER the revoked adopts — the org is not an orphan", () => {


    const org = orgNew("c5-depois");
    member(org, "viewer", true);
    member(org, "admin", false);
    expect(withoutOwner(org), "a org com um ex-membro nunca adota — órfã para sempre").toBe(0);
  });

  it("6. ⚠️ REACTIVATING a member DOES NOT adopt — the trigger is INSERT only", () => {
    const org = orgNew("c6-reativado");
    const u = member(org, "admin", true);
    expect(withoutOwner(org)).toBeGreaterThan(0);
    sql(`update user_organizations set revoked_at = null
          where organization_id = '${org}' and user_id = '${u}';`);
    expect(
      withoutOwner(org),
      "a reativação passou a adotar — se o trigger ganhou `after update`, atualize este caso",
    ).toBeGreaterThan(0);
  });
});
