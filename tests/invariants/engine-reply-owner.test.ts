import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG_PUB = "eeee0000-0000-4000-8000-000000000001";
const ORGWITHOUT = "eeee0000-0000-4000-8000-000000000002";
const ORG_ARQ = "eeee0000-0000-4000-8000-000000000003";


function engineHasOwner(org: string): boolean {
  return (
    sql(`
      select exists(
        select 1 from public.ai_agents a
         join public.ai_agent_versions v on v.id = a.published_version_id
        where a.organization_id = '${org}' and a.archived_at is null
      );
    `) === "t"
  );
}


function embutidoCede(org: string): boolean {
  return (
    sql(`
      select exists(
        select 1 from public.ai_agents a
        where a.organization_id = '${org}'
          and a.published_version_id is not null
          and a.archived_at is null
      );
    `) === "t"
  );
}

function seed(): void {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_PUB}', 'eng-pub', 'Engine Publicado', 'Eng Pub'),
      ('${ORGWITHOUT}', 'eng-sem', 'Engine Sem Publicacao', 'Eng Sem'),
      ('${ORG_ARQ}', 'eng-arq', 'Engine Arquivado', 'Eng Arq')
      on conflict do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt, is_active)
      values
        ('eeee1111-0000-4000-8000-000000000001', '${ORG_PUB}', 'Publicado', 'p', true),
        ('eeee1111-0000-4000-8000-000000000002', '${ORGWITHOUT}', 'Só rascunho', 'p', true),
        ('eeee1111-0000-4000-8000-000000000003', '${ORG_ARQ}', 'Arquivado', 'p', true)
      on conflict do nothing;

    -- ai_agent_versions.channel_session_id é NOT NULL: a versão publicada
    -- carrega o canal por onde ela fala. O engine é justamente quem age por
    -- canal, então o dublê tem de ter a linha de verdade.
    do $eng$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values
          ('eeee3333-0000-4000-8000-000000000001', '${ORG_PUB}', 'eng-pub-sess', '\\x00'::bytea),
          ('eeee3333-0000-4000-8000-000000000003', '${ORG_ARQ}', 'eng-arq-sess', '\\x00'::bytea);
    exception when unique_violation then null; end $eng$;

    insert into public.ai_agent_versions
      (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
      values
        ('eeee2222-0000-4000-8000-000000000001', '${ORG_PUB}', 'eeee1111-0000-4000-8000-000000000001', 1, 'p', 'anthropic', 'claude-sonnet-4-6', 'eeee3333-0000-4000-8000-000000000001', 'published'),
        ('eeee2222-0000-4000-8000-000000000003', '${ORG_ARQ}', 'eeee1111-0000-4000-8000-000000000003', 1, 'p', 'anthropic', 'claude-sonnet-4-6', 'eeee3333-0000-4000-8000-000000000003', 'published')
      on conflict do nothing;

    update public.ai_agents set published_version_id = 'eeee2222-0000-4000-8000-000000000001'
      where id = 'eeee1111-0000-4000-8000-000000000001';
    update public.ai_agents
       set published_version_id = 'eeee2222-0000-4000-8000-000000000003',
           archived_at = now()
      where id = 'eeee1111-0000-4000-8000-000000000003';
  `);
}

describe("#129 — one owner per response", () => {
  it("the scenario was sown (emptiness guard)", () => {
    seed();
    expect(sql(`select count(*) from public.ai_agents where organization_id in ('${ORG_PUB}','${ORGWITHOUT}','${ORG_ARQ}');`)).toBe("3");
  });

  it("org with published version: the engine is proprietary and the built-in CEDE", () => {
    seed();
    expect(engineHasOwner(ORG_PUB)).toBe(true);
    expect(embutidoCede(ORG_PUB)).toBe(true);
  });

  it("org without publication: the engine is NOT owned and the built-in continues to respond", () => {


    seed();
    expect(engineHasOwner(ORGWITHOUT)).toBe(false);
    expect(
      embutidoCede(ORGWITHOUT),
      "ceder aqui deixaria a organização sem NENHUM runtime respondendo",
    ).toBe(false);
  });

  it("filed agent does not count for either", () => {
    seed();
    expect(engineHasOwner(ORG_ARQ)).toBe(false);
    expect(embutidoCede(ORG_ARQ)).toBe(false);
  });

  it("the two predicates PARTICIPATE: never both, never neither", () => {
    seed();
    for (const org of [ORG_PUB, ORGWITHOUT, ORG_ARQ]) {
      expect(engineHasOwner(org), `org ${org}: os dois lados discordaram`).toBe(embutidoCede(org));
    }
  });
});
