import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG_A = "a0000000-0000-4000-8000-00000000000a";
const ORG_B = "b0000000-0000-4000-8000-00000000000b";
const USER_A = "a1000000-0000-4000-8000-00000000000a";
const USER_B = "b1000000-0000-4000-8000-00000000000b";
const CRED_A = "c0000000-0000-4000-8000-00000000000c";

function semear(): void {
  sql(`
    delete from public.ai_purpose_bindings where organization_id in ('${ORG_A}','${ORG_B}');
    delete from public.ai_provider_credentials where id = '${CRED_A}';
    delete from public.user_organizations where user_id in ('${USER_A}','${USER_B}');
    delete from auth.users where id in ('${USER_A}','${USER_B}');
    delete from public.organizations where id in ('${ORG_A}','${ORG_B}');

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'inv-bind-a', 'Invariante A LTDA', 'Invariante A'),
      ('${ORG_B}', 'inv-bind-b', 'Invariante B LTDA', 'Invariante B');
    insert into auth.users (id, email) values
      ('${USER_A}', 'bind-a@invariant.test'),
      ('${USER_B}', 'bind-b@invariant.test');
    insert into public.user_organizations (user_id, organization_id, role) values
      ('${USER_A}', '${ORG_A}', 'admin'),
      ('${USER_B}', '${ORG_B}', 'admin');
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4, is_active, validated_at)
      values ('${CRED_A}', '${ORG_A}', 'openai', 'chave da A', '\\x00', '\\x00', '\\x00', '1234', true, now());
    insert into public.ai_purpose_bindings (organization_id, purpose, provider, credential_id, model_id) values
      ('${ORG_A}', 'compaction', 'openai', '${CRED_A}', 'SEGREDO-DA-ORG-A'),
      ('${ORG_B}', 'compaction', 'anthropic', null, 'SEGREDO-DA-ORG-B');
    grant select, insert, update, delete on public.ai_purpose_bindings to authenticated;
  `);
}

/** Lê a tabela COMO o usuário, pelo mesmo caminho que a produção usa. */
function modelosVistosPor(userId: string): string {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select coalesce(string_agg(model_id, ',' order by model_id), '(nada)') from public.ai_purpose_bindings;
  `);
  return out.split("\n").at(-1) ?? "";
}

describe("ai_purpose_bindings — isolamento entre organizações", () => {
  beforeEach(semear);

  it("a fixture existe antes de qualquer conclusão (controle positivo)", () => {
    const total = sql(
      `select count(*) from public.ai_purpose_bindings where organization_id in ('${ORG_A}','${ORG_B}')`,
    );
    expect(total).toBe("2");
  });

  it("cada organização enxerga apenas o próprio binding", () => {
    expect(modelosVistosPor(USER_A)).toBe("SEGREDO-DA-ORG-A");
    expect(modelosVistosPor(USER_B)).toBe("SEGREDO-DA-ORG-B");
  });

  it("escrever na organização alheia é barrado pela RLS", () => {
    let erro = "";
    try {
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);
        insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id)
        values ('${ORG_B}', 'flush', 'openai', 'INVASOR');
      `);
    } catch (e) {
      erro = motivoDoErro(e);
    }
    expect(erro).toMatch(/row-level security/i);
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where model_id = 'INVASOR'`),
    ).toBe("0");
  });
});

describe("ai_purpose_bindings — uma escolha por ponto", () => {
  beforeEach(semear);

  it("recusa um segundo binding para o mesmo ponto da mesma organização", () => {
    let erro = "";
    try {
      sql(`
        insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id)
        values ('${ORG_A}', 'compaction', 'anthropic', 'DUPLICATA');
      `);
    } catch (e) {
      erro = motivoDoErro(e);
    }
    expect(erro).toContain("ai_purpose_bindings_org_purpose_unique");
  });

  it("aceita o MESMO ponto em organizações diferentes", () => {
    expect(
      sql(
        `select count(*) from public.ai_purpose_bindings
          where purpose = 'compaction' and organization_id in ('${ORG_A}','${ORG_B}')`,
      ),
    ).toBe("2");
  });
});

describe("ai_purpose_bindings — o que acontece quando a chave some", () => {
  beforeEach(semear);

  it("apagar a credencial NÃO apaga a configuração do ponto", () => {
    const bindingsDaOrgA = () =>
      sql(
        `select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_A}'`,
      );
    expect(bindingsDaOrgA()).toBe("1");
    sql(`delete from public.ai_provider_credentials where id = '${CRED_A}'`);
    expect(
      bindingsDaOrgA(),
      "o binding foi APAGADO junto com a credencial — rotacionar a chave zera a configuração dos pontos",
    ).toBe("1");

    // A referência some (é o que `set null` faz), mas a ESCOLHA fica.
    expect(
      sql(
        `select count(*) from public.ai_purpose_bindings
          where organization_id = '${ORG_A}' and credential_id is null`,
      ),
    ).toBe("1");
    expect(
      sql(
        `select provider || '|' || model_id from public.ai_purpose_bindings
          where organization_id = '${ORG_A}'`,
      ),
      "a escolha de provedor/modelo não sobreviveu à remoção da chave",
    ).toBe("openai|SEGREDO-DA-ORG-A");

    // E não levou junto o binding da OUTRA organização.
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_B}'`),
    ).toBe("1");
  });

  it("apagar a organização leva os bindings dela", () => {
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_B}'`),
    ).toBe("1");
    sql(`delete from public.organizations where id = '${ORG_B}'`);
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_B}'`),
    ).toBe("0");
  });
});

describe("ai_purpose_bindings — o apêndice do baseline se auto-cura", () => {
  it("deduplica dado preexistente antes de criar a constraint única", () => {
    sql(`
      delete from public.ai_purpose_bindings where organization_id = '${ORG_A}';
      delete from public.organizations where id = '${ORG_A}';
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG_A}', 'inv-bind-a', 'Invariante A LTDA', 'Invariante A');
      alter table public.ai_purpose_bindings drop constraint if exists ai_purpose_bindings_org_purpose_unique;
      insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id, updated_at) values
        ('${ORG_A}', 'flush', 'anthropic', 'MODELO-ANTIGO', now() - interval '2 day'),
        ('${ORG_A}', 'flush', 'openai',    'MODELO-NOVO',   now());
    `);
    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_A}'`),
    ).toBe("2");

    sql(trechoDeAutoCuraDoBaseline());

    expect(
      sql(`select count(*) from public.ai_purpose_bindings where organization_id = '${ORG_A}'`),
    ).toBe("1");
    expect(
      sql(`select model_id from public.ai_purpose_bindings where organization_id = '${ORG_A}'`),
    ).toBe("MODELO-NOVO");
    expect(
      sql(`select count(*) from pg_constraint where conname = 'ai_purpose_bindings_org_purpose_unique'`),
    ).toBe("1");
  });
});

function trechoDeAutoCuraDoBaseline(): string {
  const baseline = readFileSync("supabase/baseline.sql", "utf8");
  const inicio = baseline.indexOf("delete from public.ai_purpose_bindings a");
  const fimMarcador = "end $$;";
  const fim = baseline.indexOf(fimMarcador, inicio);
  if (inicio === -1 || fim === -1) {
    throw new Error(
      "bloco de auto-cura de ai_purpose_bindings não encontrado em supabase/baseline.sql — " +
        "se ele foi removido, clones com dado duplicado ficam sem a constraint única",
    );
  }
  return baseline.slice(inicio, fim + fimMarcador.length);
}
