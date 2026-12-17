import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function last(out: string): string {
  const rows = out.split("\n");
  return rows[rows.length - 1] ?? "";
}


function tries(command: string): string {
  return last(
    sql(`
      create or replace function pg_temp.tenta(q text) returns text language plpgsql as $f$
      begin execute q; return 'ok'; exception when others then return sqlstate; end $f$;
      select pg_temp.tenta($q$ ${command} $q$);
    `),
  );
}


function accountHow(user: string, query: string): number {
  const out = last(
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', false);
      ${query}
    `),
  );
  if (!/^\d+$/.test(out)) throw new Error(`saída inesperada: ${out}`);
  return Number(out);
}

const ORG = "03940000-0000-4000-8000-00000000000a";
const ORG_B = "03940000-0000-4000-8000-00000000000b";
const ADMIN = "03940000-1111-4000-8000-00000000000a";
const ADMIN_B = "03940000-1111-4000-8000-00000000000b";
const SESSION_B = "03940000-2222-4000-8000-00000000000b";
const SCRIPT = "03940000-3333-4000-8000-00000000000a";
const VERSION = "03940000-4444-4000-8000-00000000000a";
const FOLLOWUP = "03940000-3333-4000-8000-0000000000fa";
const VERSION_FOLLOWUP = "03940000-4444-4000-8000-0000000000fa";
const VIA_SCREEN = "03940000-5555-4000-8000-000000000001";
const VIA_ORDER = "03940000-5555-4000-8000-000000000002";
const SLOT = "03940000-5555-4000-8000-000000000003";

const NAME = "Bruno Almeida Feliz";
const GRAPH = JSON.stringify({
  nodes: [
    { id: "t", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    {
      id: "c1",
      type: "collect",
      label: "Name",
      position: { x: 0, y: 0 },
      config: { key: "nome_completo", label: "Full name", type: "text", required: true, permite_correcao: true },
    },
    { id: "e", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [
    { id: "a", source: "t", target: "c1", priority: 0, condition: { type: "always" } },
    { id: "b", source: "c1", target: "e", priority: 0, condition: { type: "always" } },
  ],
});

function scriptCollecting(contact: string): string {
  return `
    insert into public.followup_enrollments
      (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
    values ('${ORG}', '${SCRIPT}', '${VERSION}', '${contact}', 't', 'coletando', null)`;
}

beforeAll(() => {
  const contacts = [VIA_SCREEN, VIA_ORDER, SLOT]
    .map(
      (c) => `
    insert into public.contacts (id, organization_id, name, display_name, custom_fields)
      values ('${c}', '${ORG}', '${NAME}', '${NAME}', '{"nome_completo":"${NAME}","cidade":"Campinas"}'::jsonb);`,
    )
    .join("\n");
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'roteiro-a@invariant.test'), ('${ADMIN_B}', 'roteiro-b@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'roteiro-0394-a', 'Roteiro A', 'Roteiro A'),
      ('${ORG_B}', 'roteiro-0394-b', 'Roteiro B', 'Roteiro B');
    insert into public.user_organizations (organization_id, user_id, role, accepted_at) values
      ('${ORG}', '${ADMIN}', 'admin', now()), ('${ORG_B}', '${ADMIN_B}', 'admin', now());
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION_B}', '${ORG_B}', 'roteiro-0394-b', '\\x00'::bytea);

    insert into public.followup_flow_pointers (id, organization_id, name, status, surface)
      values ('${SCRIPT}', '${ORG}', 'Cadastro', 'active', 'atendimento'),
             ('${FOLLOWUP}', '${ORG}', 'Retomada', 'active', 'followup');
    insert into public.followup_flow_versions (id, organization_id, pointer_id, graph)
      values ('${VERSION}', '${ORG}', '${SCRIPT}', '${GRAPH}'::jsonb),
             ('${VERSION_FOLLOWUP}', '${ORG}', '${FOLLOWUP}', '${GRAPH}'::jsonb);
    update public.followup_flow_pointers set active_version_id = '${VERSION}' where id = '${SCRIPT}';
    update public.followup_flow_pointers set active_version_id = '${VERSION_FOLLOWUP}' where id = '${FOLLOWUP}';

    ${contacts}
    ${scriptCollecting(VIA_SCREEN)};
    ${scriptCollecting(VIA_ORDER)};
    insert into public.followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, payload)
      select '${ORG}', e.id, 'c1', 'roteiro_resposta', '{"campo":"nome_completo","origem":"validador"}'::jsonb
        from public.followup_enrollments e
       where e.organization_id = '${ORG}' and e.status = 'coletando';
  `);
});

describe("isolation between companies", () => {
  it("A's admin sees the script, the track and the responses (positive control)", () => {
    expect(accountHow(ADMIN, `select count(*) from public.followup_enrollments where organization_id = '${ORG}' and status = 'coletando';`)).toBe(2);
    expect(accountHow(ADMIN, `select count(*) from public.followup_enrollment_events where organization_id = '${ORG}' and event_type like 'roteiro_%';`)).toBe(2);
    expect(accountHow(ADMIN, `select count(*) from public.contacts where id = '${VIA_SCREEN}' and custom_fields ? 'nome_completo';`)).toBe(1);
  });

  it("B's admin doesn't see any of this", () => {
    expect(accountHow(ADMIN_B, `select count(*) from public.followup_enrollments where organization_id = '${ORG}';`)).toBe(0);
    expect(accountHow(ADMIN_B, `select count(*) from public.followup_enrollment_events where organization_id = '${ORG}';`)).toBe(0);
    expect(accountHow(ADMIN_B, `select count(*) from public.contacts where organization_id = '${ORG}';`)).toBe(0);
  });

  it("B's router does not point to A's route (composite FK)", () => {
    const setup = sql(`
      insert into public.ai_agents (id, organization_id, name, system_prompt)
        values ('03940000-6666-4000-8000-00000000000b', '${ORG_B}', 'Agente B', 'x') on conflict do nothing;
      insert into public.ai_routers (id, organization_id, name, channel_session_id)
        values ('03940000-7777-4000-8000-00000000000b', '${ORG_B}', 'Roteador B', '${SESSION_B}') on conflict do nothing;
      select 'ok';
    `);
    expect(last(setup)).toBe("ok");
    expect(
      tries(`insert into public.ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description, flow_pointer_id)
             values ('${ORG_B}', '03940000-7777-4000-8000-00000000000b', '03940000-6666-4000-8000-00000000000b',
                     'troca', 'quer dar a moto na troca', '${SCRIPT}')`),
    ).toBe("23503");
  });
});

describe("the role in the script belongs to him, not the follow-up", () => {
  it("a second script 'collecting' on the same contact is refused (23505)", () => {
    expect(tries(scriptCollecting(VIA_SCREEN))).toBe("23505");
  });

  it("⭐ vivo follow-up coexists with the script in the same contact (block 3 of the test)", () => {
    expect(tries(scriptCollecting(SLOT))).toBe("ok");
    expect(
      tries(`insert into public.followup_enrollments
               (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
             values ('${ORG}', '${FOLLOWUP}', '${VERSION_FOLLOWUP}', '${SLOT}', 't', 'active', now())`),
    ).toBe("ok");
  });
});

describe("surface and status go together", () => {
  it("service script as 'active' is rejected (23514)", () => {
    expect(
      tries(`insert into public.followup_enrollments
               (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
             values ('${ORG}', '${SCRIPT}', '${VERSION}', '${VIA_ORDER}', 't', 'active', now())`),
    ).toBe("23514");
  });

  it("'collecting' in a follow-up flow is refused (23514)", () => {
    expect(
      tries(`insert into public.followup_enrollments
               (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
             values ('${ORG}', '${FOLLOWUP}', '${VERSION_FOLLOWUP}', '${VIA_ORDER}', 't', 'coletando', null)`),
    ).toBe("23514");
  });
});

describe("LGPD: anonymizing erases responses and closes the script, both ways", () => {
  function residuo(contact: string): string {
    return sql(`
      select coalesce(string_agg(onde, ',' order by onde), '') from (
        select 'custom_fields' as onde from public.contacts
         where id = '${contact}' and custom_fields <> '{}'::jsonb
        union
        select 'roteiro_vivo' from public.followup_enrollments
         where contact_id = '${contact}' and status = 'coletando'
        union
        select 'trilha_com_valor' from public.followup_enrollment_events ev
          join public.followup_enrollments e on e.id = ev.enrollment_id
         where e.contact_id = '${contact}' and ev.payload::text ilike '%Bruno%'
      ) r;
    `);
  }

  it("BEFORE: responses upon contact and living script (positive control)", () => {
    expect(residuo(VIA_SCREEN)).toBe("custom_fields,roteiro_vivo");
    expect(residuo(VIA_ORDER)).toBe("custom_fields,roteiro_vivo");
  });

  it("⭐ via SCREEN (the UPDATE of fn_lgpd_anonymize_contact)", () => {
    sql(`
      update public.contacts set
        name = null, display_name = 'Contato Anonimizado #03940000',
        email = null, phone_number = null, cpf_encrypted = null, cpf_hash = null, birthdate = null,
        is_anonymized = true, anonymized_at = now(), updated_at = now()
      where organization_id = '${ORG}' and id = '${VIA_SCREEN}';
    `);
    expect(residuo(VIA_SCREEN)).toBe("");
    expect(
      sql(`select status || '|' || cancel_reason from public.followup_enrollments where contact_id = '${VIA_SCREEN}' and pointer_id = '${SCRIPT}';`),
    ).toBe("cancelled|Contato anonimizado (LGPD)");
  });

  it("⭐ by formal REQUEST (fn_lgpd_cascade_redact_contact)", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${VIA_ORDER}', null);`);
    expect(residuo(VIA_ORDER)).toBe("");
  });

  it("after forgetting, the script does not rewrite: anonymized contact does not receive a response", () => {
    sql(`
      update public.contacts
         set custom_fields = coalesce(custom_fields, '{}'::jsonb) || jsonb_build_object('nome_completo', 'Bruno')
       where organization_id = '${ORG}' and id = '${VIA_SCREEN}' and not coalesce(is_anonymized, false);
    `);
    expect(residuo(VIA_SCREEN)).toBe("");
  });
});
