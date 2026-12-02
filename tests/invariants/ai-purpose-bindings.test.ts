import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "a0000000-0000-4000-8000-00000000000a";
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const USER = "a1000000-0000-4000-8000-00000000000a";
const USER_B = "b1000000-0000-4000-8000-00000000000b";
const CRED = "c0000000-0000-4000-8000-00000000000c";

function seed(): void {
  sql(`
    delete from public.ai_purpose_bindings where organization_id in ('${ORG}','${ORG_B}');
    delete from public.ai_provider_credentials where id = '${CRED}';
    delete from public.user_organizations where user_id in ('${USER}','${USER_B}');
    delete from auth.users where id in ('${USER}','${USER_B}');
    delete from public.organizations where id in ('${ORG}','${ORG_B}');

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-bind-a', 'Invariante A LTDA', 'Invariante A'),
      ('${ORG_B}', 'inv-bind-b', 'Invariante B LTDA', 'Invariante B');
    insert into auth.users (id, email) values
      ('${USER}', 'bind-a@invariant.test'),
      ('${USER_B}', 'bind-b@invariant.test');
    insert into public.user_organizations (user_id, organization_id, role) values
      ('${USER}', '${ORG}', 'admin'),
      ('${USER_B}', '${ORG_B}', 'admin');
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4, is_active, validated_at)
      values ('${CRED}', '${ORG}', 'openai', 'chave da A', '\\x00', '\\x00', '\\x00', '1234', true, now());
    insert into public.ai_purpose_bindings (organization_id, purpose, provider, credential_id, model_id) values
      ('${ORG}', 'compaction', 'openai', '${CRED}', 'SEGREDO-DA-ORG-A'),
      ('${ORG_B}', 'compaction', 'anthropic', null, 'SEGREDO-DA-ORG-B');
    grant select, insert, update, delete on public.ai_purpose_bindings to authenticated;
  `);
}


function templatesSeenBy(userId: string): string {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select coalesce(string_agg(model_id, ',' order by model_id), '(nada)') from public.ai_purpose_bindings;
  `);
  return out.split("\n").at(-1) ?? "";
}

describe("ai_purpose_bindings — isolation between organizations", () => {
  beforeEach(seed);

  it("the fixture exists before any completion (positive control)", () => {
    const total = sql(
      `select count(*) from public.ai_purpose_bindings where organization_id in ('${ORG}','${ORG_B}')`,
    );
    expect(total).toBe("2");
  });

  it("each organization only sees its own binding", () => {
    expect(templatesSeenBy(USER)).toBe("SEGREDO-DA-ORG-A");
    expect(templatesSeenBy(USER_B)).toBe("SEGREDO-DA-ORG-B");
  });

  it("writing in someone else's organization is prohibited by RLS", () => {
    let error = "";
    try {
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
        insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id)
        values ('${ORG_B}', 'flush', 'openai', 'INVASOR');
      `);
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/row-level security/i);
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where model_id = 'INVASOR'`),
    ).toBe("0");
  });
});

describe("ai_purpose_bindings — one choice per point", () => {
  beforeEach(seed);

  it("refuses a second binding to the same point from the same organization", () => {
    let error = "";
    try {
      sql(`
        insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id)
        values ('${ORG}', 'compaction', 'anthropic', 'DUPLICATA');
      `);
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toContain("ai_purpose_bindings_org_purpose_unique");
  });

  it("accepts the SAME point in different organizations", () => {
    expect(
      sql(
        `select count(*) from public.ai_purpose_bindings
          where purpose = 'compaction' and organization_id in ('${ORG}','${ORG_B}')`,
      ),
    ).toBe("2");
  });
});

describe("ai_purpose_bindings — what happens when the key disappears", () => {
  beforeEach(seed);

  it("deleting the credential DOES NOT erase the point configuration", () => {
    const bindingsOfOrg = () =>
      sql(
        `select count(*) from public.ai_purpose_bindings where organization_id = '${ORG}'`,
      );
    expect(bindingsOfOrg()).toBe("1");
    sql(`delete from public.ai_provider_credentials where id = '${CRED}'`);
    expect(
      bindingsOfOrg(),
      "o binding foi APAGADO junto com a credencial — rotacionar a chave zera a configuração dos pontos",
    ).toBe("1");


    expect(
      sql(
        `select count(*) from public.ai_purpose_bindings
          where organization_id = '${ORG}' and credential_id is null`,
      ),
    ).toBe("1");
    expect(
      sql(
        `select provider || '|' || model_id from public.ai_purpose_bindings
          where organization_id = '${ORG}'`,
      ),
      "a escolha de provedor/modelo não sobreviveu à remoção da chave",
    ).toBe("openai|SEGREDO-DA-ORG-A");


    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_B}'`),
    ).toBe("1");
  });

  it("deleting the organization takes its bindings", () => {
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_B}'`),
    ).toBe("1");
    sql(`delete from public.organizations where id = '${ORG_B}'`);
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_B}'`),
    ).toBe("0");
  });
});

describe("ai_purpose_bindings — baseline appendix heals itself", () => {
  it("deduplicates pre-existing data before creating the unique constraint", () => {
    sql(`
      delete from public.ai_purpose_bindings where organization_id = '${ORG}';
      delete from public.organizations where id = '${ORG}';
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'inv-bind-a', 'Invariante A LTDA', 'Invariante A');
      alter table public.ai_purpose_bindings drop constraint if exists ai_purpose_bindings_org_purpose_unique;
      insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id, updated_at) values
        ('${ORG}', 'flush', 'anthropic', 'MODELO-ANTIGO', now() - interval '2 day'),
        ('${ORG}', 'flush', 'openai',    'MODELO-NOVO',   now());
    `);
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG}'`),
    ).toBe("2");

    sql(excerptOfAutoCureOfBaseline());

    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG}'`),
    ).toBe("1");
    expect(
      sql(`select model_id from public.ai_purpose_bindings where organization_id = '${ORG}'`),
    ).toBe("MODELO-NOVO");
    expect(
      sql(`select count(*) from pg_constraint where conname = 'ai_purpose_bindings_org_purpose_unique'`),
    ).toBe("1");
  });
});

function excerptOfAutoCureOfBaseline(): string {
  const baseline = readFileSync("supabase/baseline.sql", "utf8");
  const start = baseline.indexOf("delete from public.ai_purpose_bindings a");
  const endMarcador = "end $$;";
  const end = baseline.indexOf(endMarcador, start);
  if (start === -1 || end === -1) {
    throw new Error(
      "bloco de auto-cura de ai_purpose_bindings não encontrado em supabase/baseline.sql — " +
        "se ele foi removido, clones com dado duplicado ficam sem a constraint única",
    );
  }
  return baseline.slice(start, end + endMarcador.length);
}
