import { beforeAll, describe, expect, it } from "vitest";

import { redigirToolCalls } from "@/lib/lgpd/cascata";

import { sql } from "./gov-helpers";

const ORG = "1964a000-0000-4000-8000-00000000000a";

const TARGET = "1964a000-1111-4000-8000-000000000001";

const NEIGHBOR = "1964a000-1111-4000-8000-000000000002";

const OTHER_ORG = "1964a000-2222-4000-8000-00000000000a";
const OTHERORGCONTACT = "1964a000-1111-4000-8000-000000000003";

const AGENT = "1964a000-3333-4000-8000-000000000001";
const AGENTEVERSION = "1964a000-4444-4000-8000-000000000001";
const SESS = "1964a000-5555-4000-8000-000000000001";


beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'lgpd-cascata-banco-1964', 'LGPD Cascata Banco', 'LGPD Cascata Banco'),
           ('${OTHER_ORG}', 'lgpd-cascata-banco-outra-1964', 'Outra Org', 'Outra Org')
    on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, name, display_name, social_identity)
    values
      ('${TARGET}',   '${ORG}',        'Bruno Silva Alvo',  'Bruno Silva Alvo',  'wa:5511999990000'),
      ('${NEIGHBOR}', '${ORG}',        'Carlos Vizinho',    'Carlos Vizinho',    'wa:5511888880000'),
      ('${OTHERORGCONTACT}', '${OTHER_ORG}', 'Diana Outra', 'Diana Outra', 'wa:557777000')
    on conflict (id) do nothing;

    -- Sessão de canal, agente e versão que as runs do experimento referenciam
    -- (FKs obrigatórias de ai_agent_runs / ai_agent_versions).
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
    values ('${SESS}', '${ORG}', 'lgpd-1964-sess', '\\x00'::bytea)
    on conflict (id) do nothing;

    insert into public.ai_agents (id, organization_id, name, model, system_prompt)
    values ('${AGENT}', '${ORG}', 'Agente LGPD 1964', 'anthropic/claude-sonnet-4-6', 'agente de teste')
    on conflict (id) do nothing;

    insert into public.ai_agent_versions
      (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
    values ('${AGENTEVERSION}', '${ORG}', '${AGENT}', 1, 'agente de teste', 'anthropic',
            'anthropic/claude-sonnet-4-6', '${SESS}', 'published')
    on conflict (id) do nothing;

    -- O vizinho do contato e o de outra org guardam o MESMO texto crú: só as
    -- linhas do ALVO podem sair redigidas.
    insert into public.lead_notes (organization_id, contact_id, headline, body)
    select c.organization_id, c.id, 'memória sobre Bruno', 'nome do contato: Bruno, fetch via crm_get_lead'
      from public.contacts c where c.id in ('${TARGET}', '${NEIGHBOR}', '${OTHERORGCONTACT}');

    insert into public.lead_state (organization_id, contact_id, stage, next_action, qualification)
    select c.organization_id, c.id, 'qualifying',
           'ligar para Bruno confirmar orçamento',
           '{"orçamento":"telhado","contato":"Bruno"}'::jsonb
      from public.contacts c where c.id in ('${TARGET}', '${NEIGHBOR}', '${OTHERORGCONTACT}')
    on conflict (organization_id, contact_id) do nothing;

    insert into public.ai_agent_runs
      (id, organization_id, agent_id, agent_version_id, contact_id, status, tool_calls)
    select gen_random_uuid(), c.organization_id, '${AGENT}', '${AGENTEVERSION}', c.id, 'completed',
           jsonb_build_array(jsonb_build_object(
             'step', 1,
             'text', 'buscando lead de Bruno',
             'tool_calls', jsonb_build_array(
               jsonb_build_object('tool_name', 'crm_get_lead', 'args', jsonb_build_object('name', 'Bruno')),
               jsonb_build_object('tool_name', 'crm_create_activity', 'args', jsonb_build_object('note', 'cliente Bruno quer orçamento'))
             )
           ))
      from public.contacts c where c.id in ('${TARGET}', '${NEIGHBOR}', '${OTHERORGCONTACT}');
  `);
});


function noteOf(contact: string): string {
  return sql(`
    select coalesce(headline,'<null>') || '|'
        || coalesce(body,'<null>') || '|'
        || coalesce(embedding::text,'<null>')
      from public.lead_notes where contact_id = '${contact}';
  `);
}


function stateOf(contact: string): string {
  return sql(`
    select coalesce(next_action::text,'<null>') || '|' || qualification::text
      from public.lead_state where contact_id = '${contact}';
  `);
}


function toolCallsOf(contact: string): string {
  return sql(`
    select coalesce(string_agg(tool_calls::text, ';' order by id), '<vazio>')
      from public.ai_agent_runs where contact_id = '${contact}';
  `);
}

function socialOf(contact: string): string {
  return sql(`select coalesce(social_identity::text,'<null>') from public.contacts where id = '${contact}';`);
}


function becomeAnonymized(contact: string): void {
  sql(`update public.contacts set is_anonymized = true, anonymized_at = now()
        where id = '${contact}' and organization_id = '${ORG}';`);
}

describe("LGPD: the bank's cascade reaches the four sources at the turn of is_anonymized", () => {
  it("the turn trigger (0391) is installed and active, and reaches the 4 tables", () => {
    expect(sql(`
      select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
       where c.relname = 'contacts'
         and t.tgname = 'trg_redigir_conversas_ao_anonimizar'
         and not t.tgisinternal
         and t.tgenabled <> 'D';
    `)).toBe("1");
    expect(sql(`
      select count(*) from pg_proc p
       where p.proname = 'fn_redigir_conversas_ao_anonimizar'
         and p.pronamespace = 'public'::regnamespace;
    `)).toBe("1");
  });

  it("before the turn, the three contacts keep the SAME text — the experiment has mass", () => {
    expect(noteOf(TARGET)).toBe("memória sobre Bruno|nome do contato: Bruno, fetch via crm_get_lead|<null>");
    expect(noteOf(NEIGHBOR)).toBe(noteOf(TARGET));
    expect(noteOf(OTHERORGCONTACT)).toBe(noteOf(TARGET));
    expect(stateOf(TARGET)).toContain("ligar para Bruno confirmar orçamento");
    expect(toolCallsOf(TARGET)).toContain("crm_get_lead");
    expect(socialOf(TARGET)).toBe("wa:5511999990000");
  });

  it("turning is_anonymized (direct update, without the app) redacts the four TARGET sources", () => {
    becomeAnonymized(TARGET);

    expect(noteOf(TARGET)).toBe("(anonimizado)|(anonimizado)|<null>");

    const tc = toolCallsOf(TARGET);
    expect(tc).toContain('"tool_name": "crm_get_lead"');
    expect(tc).toContain('"redacted": true');
    expect(tc).not.toContain("Bruno");
    expect(tc).not.toContain("telhado");
    expect(tc).not.toContain('"args"');

    expect(stateOf(TARGET)).toContain("<null>|{}");
    expect(socialOf(TARGET)).toBe("<null>");
  });

  it("the neighbor in the SAME org and that of ANOTHER org remain INTACT — org×contact filter", () => {
    expect(noteOf(NEIGHBOR)).toBe("memória sobre Bruno|nome do contato: Bruno, fetch via crm_get_lead|<null>");
    expect(noteOf(OTHERORGCONTACT)).toBe("memória sobre Bruno|nome do contato: Bruno, fetch via crm_get_lead|<null>");
    expect(stateOf(NEIGHBOR)).toContain("ligar para Bruno confirmar orçamento");
    expect(stateOf(OTHERORGCONTACT)).toContain("ligar para Bruno confirmar orçamento");
    expect(toolCallsOf(NEIGHBOR)).toContain("crm_get_lead");
    expect(toolCallsOf(NEIGHBOR)).toContain("Bruno");
    expect(toolCallsOf(OTHERORGCONTACT)).toContain("crm_get_lead");
    expect(socialOf(NEIGHBOR)).toBe("wa:5511888880000");
    expect(socialOf(OTHERORGCONTACT)).toBe("wa:557777000");
  });

  it("idempotent: the second flip doesn't touch anything (WHERE guard doesn't rewrite)", () => {

    becomeAnonymized(TARGET);
    expect(noteOf(TARGET)).toBe("(anonimizado)|(anonimizado)|<null>");
    expect(toolCallsOf(TARGET)).not.toContain("Bruno");
    expect(socialOf(TARGET)).toBe("<null>");
  });

  it("composeToolCalls SQL mirror returns the SAME jsonb as the app", () => {
    const entries: unknown[] = [
      [],
      [{ step: 1, text: "buscando Bruno", tool_calls: [{ tool_name: "crm_get_lead", args: { name: "Bruno" } }] }],
      [
        { step: 2, tool_name: "responder", tool_calls: [] },
        { text: "sem step", tool_calls: [{ args: { x: 1 } }, { tool_name: "crm_create_activity" }] },
        { step: 3 },
      ],
    ];
    for (const entry of entries) {
      const literal = JSON.stringify(entry).replace(/'/g, "''");
      const ofDatabase: unknown = JSON.parse(
        sql(`select public.fn_lgpd_redigir_tool_calls('${literal}'::jsonb)::text;`).trim(),
      );
      expect(ofDatabase).toEqual(redigirToolCalls(entry));
    }
  });
});
