import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql, writeCountAs } from "./gov-helpers";


const ORG = "0392aaaa-0000-4000-8000-000000000001";
const ORG_B = "0392bbbb-0000-4000-8000-000000000002";
const USER = "0392aaaa-1111-4000-8000-000000000001";
const USER_B = "0392bbbb-1111-4000-8000-000000000002";
const SESS = "0392aaaa-2222-4000-8000-000000000001";
const SESS_B = "0392bbbb-2222-4000-8000-000000000002";
const CT = "0392aaaa-3333-4000-8000-000000000001";
const CT_B = "0392bbbb-3333-4000-8000-000000000002";
const CV = "0392aaaa-4444-4000-8000-000000000001";
const CV_B = "0392bbbb-4444-4000-8000-000000000002";
const DM = "0392aaaa-5555-4000-8000-000000000001";
const DM_B = "0392bbbb-5555-4000-8000-000000000002";

function seed(org: string, user: string, sess: string, ct: string, cv: string, dm: string, tag: string): string {
  return `
    insert into auth.users (id, email) values ('${user}', 'dm-${tag}@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${org}', 'dm-inv-${tag}', 'Demandas Inv ${tag}', 'DM ${tag}')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${user}', '${org}', 'agent', now())
      on conflict do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${sess}', '${org}', 'dm-inv-${tag}', '\\x00'::bytea)
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${ct}', '${org}', 'Demandas Inv Contact ${tag}')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id)
      values ('${cv}', '${org}', '${ct}', '${sess}')
      on conflict (id) do nothing;
    insert into public.demandas (id, organization_id, contact_id, origem, estado, dono_kind, assunto, proximo_passo)
      values ('${dm}', '${org}', '${ct}', 'manual', 'aberta', 'ia', 'assunto da org ${tag}', 'sonda de invariante')
      on conflict (id) do nothing;
    insert into public.demanda_conversas (organization_id, demanda_id, conversation_id)
      values ('${org}', '${dm}', '${cv}')
      on conflict do nothing;
  `;
}

beforeAll(() => {
  sql(
    seed(ORG, USER, SESS, CT, CV, DM, "a") +
      seed(ORG_B, USER_B, SESS_B, CT_B, CV_B, DM_B, "b"),
  );
});

describe.each(["demandas", "demanda_conversas"] as const)("RLS de %s", (table) => {
  it("positive control: each user reads their OWN organization's line", () => {

    expect(
      countAs(USER, `select count(*) from public.${table} where organization_id = '${ORG}';`),
    ).toBe(1);
    expect(
      countAs(USER_B, `select count(*) from public.${table} where organization_id = '${ORG_B}';`),
    ).toBe(1);
  });

  it("user A does NOT read anything from B, and user B reads nothing from A", () => {
    expect(
      countAs(USER, `select count(*) from public.${table} where organization_id = '${ORG_B}';`),
    ).toBe(0);
    expect(
      countAs(USER_B, `select count(*) from public.${table} where organization_id = '${ORG}';`),
    ).toBe(0);
  });

  it("A's user DOES NOT change or delete B's line", () => {
    expect(
      writeCountAs(
        USER,
        `update public.${table} set organization_id = organization_id where organization_id = '${ORG_B}'`,
      ),
    ).toBe(0);
    expect(
      writeCountAs(USER, `delete from public.${table} where organization_id = '${ORG_B}'`),
    ).toBe(0);
    expect(
      countAs(USER_B, `select count(*) from public.${table} where organization_id = '${ORG_B}';`),
    ).toBe(1);
  });
});

describe("the `with check` side: A's user DOES NOT write WITH B's organization_id", () => {
  it("demandas", () => {
    expect(
      writeCountAs(
        USER,
        `insert into public.demandas (organization_id, contact_id, origem, estado, dono_kind)
           values ('${ORG_B}', '${CT_B}', 'manual', 'aberta', 'ia')`,
      ),
    ).toBe(0);
  });

  it("demand_conversations", () => {


    expect(
      writeCountAs(
        USER,
        `insert into public.demanda_conversas (organization_id, demanda_id, conversation_id)
           values ('${ORG_B}', '${DM_B}', '${CV}')`,
      ),
    ).toBe(0);
  });
});
