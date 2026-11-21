import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG_PUB = "eeee0000-0000-4000-8000-000000000001";
const ORG_SEM = "eeee0000-0000-4000-8000-000000000002";
const ORG_ARQ = "eeee0000-0000-4000-8000-000000000003";

/** Réplica FIEL do predicado do engine (agent-config.ts): join em published + não arquivado. */
function engineTemDono(org: string): boolean {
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

/** Réplica FIEL do predicado novo do worker embutido (ai-response-worker.ts). */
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

function semear(): void {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_PUB}', 'eng-pub', 'Engine Publicado', 'Eng Pub'),
      ('${ORG_SEM}', 'eng-sem', 'Engine Sem Publicacao', 'Eng Sem'),
      ('${ORG_ARQ}', 'eng-arq', 'Engine Arquivado', 'Eng Arq')
      on conflict do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt, is_active)
      values
        ('eeee1111-0000-4000-8000-000000000001', '${ORG_PUB}', 'Publicado', 'p', true),
        ('eeee1111-0000-4000-8000-000000000002', '${ORG_SEM}', 'Só rascunho', 'p', true),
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

describe("#129 — um dono por resposta", () => {
  it("o cenário foi semeado (guarda de vacuidade)", () => {
    semear();
    expect(sql(`select count(*) from public.ai_agents where organization_id in ('${ORG_PUB}','${ORG_SEM}','${ORG_ARQ}');`)).toBe("3");
  });

  it("org com versão publicada: o engine é dono e o embutido CEDE", () => {
    semear();
    expect(engineTemDono(ORG_PUB)).toBe(true);
    expect(embutidoCede(ORG_PUB)).toBe(true);
  });

  it("org sem publicação: o engine NÃO é dono e o embutido segue respondendo", () => {
    // O caso que impede a trava de silenciar a IA de quem nunca publicou — sem
    // `published_version_id` o engine não seleciona agente nenhum.
    semear();
    expect(engineTemDono(ORG_SEM)).toBe(false);
    expect(
      embutidoCede(ORG_SEM),
      "ceder aqui deixaria a organização sem NENHUM runtime respondendo",
    ).toBe(false);
  });

  it("agente arquivado não conta para nenhum dos dois", () => {
    semear();
    expect(engineTemDono(ORG_ARQ)).toBe(false);
    expect(embutidoCede(ORG_ARQ)).toBe(false);
  });

  it("os dois predicados PARTICIONAM: nunca ambos, nunca nenhum", () => {
    semear();
    for (const org of [ORG_PUB, ORG_SEM, ORG_ARQ]) {
      expect(engineTemDono(org), `org ${org}: os dois lados discordaram`).toBe(embutidoCede(org));
    }
  });
});
