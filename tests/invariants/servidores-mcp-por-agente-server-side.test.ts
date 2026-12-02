import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLES = ["ai_agent_mcp_servers", "mcp_oauth_pedidos", "contato_mcp_credenciais"] as const;

const ORG_X = "9095aaaa-0000-4000-8000-000000000001";
const ORG_Y = "9095aaaa-0000-4000-8000-000000000002";
const USER_X = "9095bbbb-0000-4000-8000-000000000001";
const USER_Y = "9095bbbb-0000-4000-8000-000000000002";
const AGENT = "9095cccc-0000-4000-8000-000000000001";
const SERVER = "9095dddd-0000-4000-8000-000000000001";
const SESSION = "9095eeee-0000-4000-8000-000000000001";
const CONTACT = "9095ffff-0000-4000-8000-00000000000a";
const CONTACT_B = "9095ffff-0000-4000-8000-00000000000b";
const CONVERSATION = "90951111-0000-4000-8000-00000000000a";
const CRED = "90952222-0000-4000-8000-00000000000a";
const CRED_B = "90952222-0000-4000-8000-00000000000b";

function errorUnder(role: string, command: string, user?: string): string | null {
  const jwt = user
    ? `select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);`
    : "";
  try {
    sql(`begin;\n${jwt}\nset local role ${role};\n${command};\ncommit;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function privilegesOf(table: string, role: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = '${table}' and grantee = '${role}';
  `).trim();
}

const credential = (id: string, contact: string) => `
  insert into public.contato_mcp_credenciais
    (id, organization_id, servidor_id, contact_id, access_token_encrypted, access_token_iv, access_token_tag, escopos)
  values ('${id}', '${ORG_X}', '${SERVER}', '${contact}', '\\x01'::bytea, '\\x02'::bytea, '\\x03'::bytea, '{casa:leitura}')
  on conflict (id) do update set revogar_apos = null, revogado_em = null;`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_X}', 'x9095@invariant.test'), ('${USER_Y}', 'y9095@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_X}', 'inv-9095-x', 'Org X 9095', 'X'), ('${ORG_Y}', 'inv-9095-y', 'Org Y 9095', 'Y')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_X}', '${ORG_X}', 'admin', now()), ('${USER_Y}', '${ORG_Y}', 'admin', now())
      on conflict do nothing;
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG_X}', 'inv-9095', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT}', '${ORG_X}', 'Contato A 9095'), ('${CONTACT_B}', '${ORG_X}', 'Contato B 9095')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${ORG_X}', '${CONTACT}', '${SESSION}', 'open')
      on conflict do nothing;
    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT}', '${ORG_X}', 'Agente 9095', '') on conflict (id) do nothing;
    insert into public.ai_agent_mcp_servers
      (id, organization_id, agent_id, nome, slug, endpoint, modo_autenticacao, retencao_apos_encerramento_horas)
    values ('${SERVER}', '${ORG_X}', '${AGENT}', 'Casa', 'casa', 'https://mcp.casa.test/mcp', 'oauth_por_contato', 2)
      on conflict (id) do nothing;
    ${credential(CRED, CONTACT)}
    ${credential(CRED_B, CONTACT_B)}
  `);
});

describe("the three OAuth tables per contact are server-side only [§5.2]", () => {
  it("exist at baseline — probe positive control", () => {
    for (const t of TABLES) {
      expect(
        sql(`select count(*) from information_schema.tables where table_schema='public' and table_name='${t}';`).trim(),
        `a 9095 não chegou ao baseline: ${t}`,
      ).toBe("1");
    }
  });

  it("`anon` and `authenticated` without any privileges; `service_role` with what you use", () => {
    for (const t of TABLES) {
      expect(privilegesOf(t, "anon"), t).toBe("NENHUM");
      expect(privilegesOf(t, "authenticated"), t).toBe("NENHUM");
      const sr = privilegesOf(t, "service_role");
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(sr, t).toContain(p);
    }
  });

  it("RLS on and no policy", () => {
    for (const t of TABLES) {
      expect(sql(`select relrowsecurity from pg_class where oid = 'public.${t}'::regclass;`).trim(), t).toBe("t");
      expect(sql(`select count(*) from pg_policies where schemaname='public' and tablename='${t}';`).trim(), t).toBe("0");
    }
  });

  it("Neither the organization's OWN admin nor anyone else's admin reads the token through PostgREST", () => {
    for (const user of [USER_X, USER_Y]) {
      const error = errorUnder("authenticated", "select access_token_encrypted from public.contato_mcp_credenciais", user);
      expect(error, "authenticated leu a credencial SEM erro — o token está exposto").not.toBeNull();
      expect(error).toContain("permission denied");
    }
    expect(errorUnder("anon", "select chave_encrypted from public.ai_agent_mcp_servers")).toContain("permission denied");
    expect(errorUnder("anon", "select code_verifier_encrypted from public.mcp_oauth_pedidos")).toContain("permission denied");
  });

  it("unique(server, contact): one token per server × contact", () => {
    expect(() => sql(credential("90952222-0000-4000-8000-0000000000ff", CONTACT))).toThrow();
  });
});

describe("termination SCHEDULES revocation — trigger without HTTP [§3]", () => {
  it("close A's conversation revoke_apos = now + retention; B intact", () => {
    sql(`update public.conversations set status = 'open' where id = '${CONVERSATION}';
         update public.contato_mcp_credenciais set revogar_apos = null where id in ('${CRED}','${CRED_B}');
         update public.conversations set status = 'closed' where id = '${CONVERSATION}';`);
    const hours = sql(`
      select round(extract(epoch from (revogar_apos - now())) / 3600)
        from public.contato_mcp_credenciais where id = '${CRED}';`).trim();
    expect(hours).toBe("2");
    expect(sql(`select revogar_apos is null from public.contato_mcp_credenciais where id = '${CRED_B}';`).trim()).toBe("t");
  });

  it("updating the conversation without changing the status does not reschedule", () => {
    sql(`update public.contato_mcp_credenciais set revogar_apos = null where id = '${CRED}';
         update public.conversations set status = 'closed' where id = '${CONVERSATION}';`);
    expect(sql(`select revogar_apos is null from public.contato_mcp_credenciais where id = '${CRED}';`).trim()).toBe("t");
  });

  it("trigger functions are not executable by anon/authenticated", () => {
    for (const f of ["fn_mcp_agenda_revogacao_no_encerramento", "fn_mcp_contato_anonimizado_revoga_acessos"]) {
      for (const role of ["anon", "authenticated"]) {
        expect(
          sql(`select has_function_privilege('${role}', 'public.${f}()', 'execute');`).trim(),
          `${role} executa ${f}`,
        ).toBe("f");
      }
    }
  });
});

describe("LGPD: anonymize revokes and deletes contact access [§3]", () => {
  it("deletes pending orders and schedules immediate revocation", () => {
    sql(`
      insert into public.mcp_oauth_pedidos
        (id, organization_id, servidor_id, contact_id, code_verifier_encrypted, code_verifier_iv, code_verifier_tag, expira_em)
      values ('${"B".repeat(43)}', '${ORG_X}', '${SERVER}', '${CONTACT_B}', '\\x01', '\\x02', '\\x03', now() + interval '10 minutes')
      on conflict (id) do nothing;
      update public.contato_mcp_credenciais set revogar_apos = null where id = '${CRED_B}';
      update public.contacts set is_anonymized = true, anonymized_at = now() where id = '${CONTACT_B}';
    `);
    expect(sql(`select count(*) from public.mcp_oauth_pedidos where contact_id = '${CONTACT_B}';`).trim()).toBe("0");
    expect(sql(`select revogar_apos <= now() from public.contato_mcp_credenciais where id = '${CRED_B}';`).trim()).toBe("t");
  });

  it("the ALREADY revoked credential (without token) also disappears during anonymization — cron only sees the active ones", () => {
    const contact = "9095ffff-0000-4000-8000-00000000000c";
    sql(`
      insert into public.contacts (id, organization_id, display_name)
        values ('${contact}', '${ORG_X}', 'Contato C 9095') on conflict do nothing;
      insert into public.contato_mcp_credenciais (organization_id, servidor_id, contact_id, escopos, revogado_em)
        values ('${ORG_X}', '${SERVER}', '${contact}', '{casa:leitura}', now())
        on conflict do nothing;
    `);

    expect(sql(`select count(*) from public.contato_mcp_credenciais where contact_id = '${contact}';`).trim()).toBe("1");
    sql(`update public.contacts set is_anonymized = true, anonymized_at = now() where id = '${contact}';`);
    expect(sql(`select count(*) from public.contato_mcp_credenciais where contact_id = '${contact}';`).trim()).toBe("0");
  });

  it("deleting server takes cascading credentials and requests", () => {
    sql(`
      insert into public.ai_agent_mcp_servers (id, organization_id, agent_id, nome, slug, endpoint, modo_autenticacao)
      values ('9095dddd-0000-4000-8000-000000000002', '${ORG_X}', '${AGENT}', 'Outro', 'outro', 'https://o.test/mcp', 'oauth_por_contato')
      on conflict (id) do nothing;
      insert into public.contato_mcp_credenciais
        (organization_id, servidor_id, contact_id, access_token_encrypted, access_token_iv, access_token_tag)
      values ('${ORG_X}', '9095dddd-0000-4000-8000-000000000002', '${CONTACT}', '\\x01', '\\x02', '\\x03')
      on conflict do nothing;
      delete from public.ai_agent_mcp_servers where id = '9095dddd-0000-4000-8000-000000000002';
    `);
    expect(
      sql(`select count(*) from public.contato_mcp_credenciais where servidor_id = '9095dddd-0000-4000-8000-000000000002';`).trim(),
    ).toBe("0");
  });

  it("delegated writing only exists with oauth_by_contact (CHECK)", () => {
    expect(() =>
      sql(`insert into public.ai_agent_mcp_servers (organization_id, agent_id, nome, slug, endpoint, modo_autenticacao, escrita_delegada)
           values ('${ORG_X}', '${AGENT}', 'X', 'x', 'https://x.test/mcp', 'chave_estatica', true);`),
    ).toThrow();
  });

  it("address with querystring or fragment is rejected by the bank (secret in the address)", () => {
    expect(() =>
      sql(`insert into public.ai_agent_mcp_servers (organization_id, agent_id, nome, slug, endpoint)
           values ('${ORG_X}', '${AGENT}', 'Q', 'q', 'https://x.test/mcp?token=abc');`),
    ).toThrow();
  });
});
