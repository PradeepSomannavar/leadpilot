import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql } from "./gov-helpers";
import {
  subscribe, asAnon, asServer, asUser, createOrganization, createPlan, createUsers, errorFrom, uuid, value, link,
} from "./cobranca-helpers";

const P = "c0b00002-0000-4000-8000";
const ORG = uuid(P, 1);
const ORG_B = uuid(P, 2);
const ADMIN = uuid(P, 11);
const AGENT = uuid(P, 12);
const ADMIN_B = uuid(P, 13);
const PLAN = uuid(P, 101);

beforeAll(() => {
  createUsers([
    [ADMIN, "admin-a-0510@invariant.test"],
    [AGENT, "agente-a-0510@invariant.test"],
    [ADMIN_B, "admin-b-0510@invariant.test"],
  ]);
  createOrganization(ORG, "cob-iso-a");
  createOrganization(ORG_B, "cob-iso-b");
  link(ADMIN, ORG, "admin");
  link(AGENT, ORG, "agent");
  link(ADMIN_B, ORG_B, "admin");
  createPlan({ id: PLAN, nome: "Isolamento" });
  subscribe(ORG, PLAN);
  subscribe(ORG_B, PLAN);
});

describe("inv. 1 — the signature of one org does not leak to the other", () => {
  it("⭐ A's admin reads A's and B's zero", () => {
    expect(countAs(ADMIN, `select count(*) from public.cobranca_assinaturas where organization_id = '${ORG}';`)).toBe(1);
    expect(countAs(ADMIN, `select count(*) from public.cobranca_assinaturas where organization_id = '${ORG_B}';`)).toBe(0);
    expect(countAs(ADMIN, `select count(*) from public.cobranca_assinaturas;`)).toBe(1);
  });

  it("⭐ B's admin reads B's and A's zero", () => {
    expect(countAs(ADMIN_B, `select count(*) from public.cobranca_assinaturas where organization_id = '${ORG_B}';`)).toBe(1);
    expect(countAs(ADMIN_B, `select count(*) from public.cobranca_assinaturas where organization_id = '${ORG}';`)).toBe(0);
  });

  it("⭐ A's agent doesn't even read the organization's own", () => {
    expect(countAs(AGENT, `select count(*) from public.cobranca_assinaturas;`)).toBe(0);
  });

  it("control: promoted to admin, the same user starts reading (the policy measures the role)", () => {
    sql(`update public.user_organizations set role = 'admin' where user_id = '${AGENT}' and organization_id = '${ORG}';`);
    try {
      expect(countAs(AGENT, `select count(*) from public.cobranca_assinaturas;`)).toBe(1);
    } finally {
      sql(`update public.user_organizations set role = 'agent' where user_id = '${AGENT}' and organization_id = '${ORG}';`);
    }
  });

  it("⭐ the session does not write, nor does A's admin on the line itself", () => {
    const commands = [
      `update public.cobranca_assinaturas set estado = 'ativa' where organization_id = '${ORG}'`,
      `insert into public.cobranca_assinaturas (organization_id, plano_id) values ('${ORG}', '${PLAN}')`,
      `delete from public.cobranca_assinaturas where organization_id = '${ORG}'`,
    ];
    for (const command of commands) {
      const e = errorFrom(asUser(ADMIN, command));
      expect(e, command).toContain("42501");
      expect(e, command).toContain("permission denied for table cobranca_assinaturas");
    }
    expect(value(`select estado from public.cobranca_assinaturas where organization_id = '${ORG}';`)).toBe("trial");
  });

  it("⭐ the session does not see the installation plans, nor does the admin", () => {
    const e = errorFrom(asUser(ADMIN, `select count(*) from public.cobranca_planos`));
    expect(e).toContain("42501");
    expect(e).toContain("permission denied for table cobranca_planos");
  });

  it("anon doesn't read either one", () => {
    for (const table of ["cobranca_assinaturas", "cobranca_planos"]) {
      const e = errorFrom(asAnon(`select count(*) from public.${table}`));
      expect(e, table).toContain(`permission denied for table ${table}`);
    }
  });

  it("control: the server reads both organizations", () => {
    expect(value(asServer(`select count(*) from public.cobranca_assinaturas where organization_id in ('${ORG}', '${ORG_B}')`))).toBe("2");
  });
});
