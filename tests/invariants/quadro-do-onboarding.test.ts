import { describe, expect, it } from "vitest";

import { sql, lastLine } from "./gov-helpers";


function createTenant(slug: string): { org: string; pipeline: string } {
  const out = sql(`
    insert into public.organizations (slug, display_name, legal_name, status)
    values ('${slug}', '${slug}', '${slug}', 'active')
    on conflict (slug) do update set display_name = excluded.display_name;
    select o.id::text, p.id::text
      from public.organizations o
      join public.crm_pipelines p on p.organization_id = o.id and p.is_default
     where o.slug = '${slug}';
  `);
  const [org, pipeline] = lastLine(out).split("|");
  return { org: org ?? "", pipeline: pipeline ?? "" };
}

const BOARD = `'[
  {"nome":"Novo contato","slug":"novo_contato","position":1000,"is_won":false,"is_lost":false,"agent_stage_hint":"new"},
  {"nome":"Já respondi","slug":"ja_respondi","position":2000,"is_won":false,"is_lost":false,"agent_stage_hint":"contacted"},
  {"nome":"Consulta marcada","slug":"consulta_marcada","position":3000,"is_won":true,"is_lost":false,"agent_stage_hint":"won"},
  {"nome":"Não vai marcar","slug":"nao_vai_marcar","position":4000,"is_won":false,"is_lost":true,"agent_stage_hint":"lost"}
]'::jsonb`;

function apply(org: string, pipeline: string, stages = BOARD): string {
  return lastLine(
    sql(`select public.fn_aplicar_quadro_do_onboarding(
           '${org}'::uuid, '${pipeline}'::uuid, 'Agendamentos', 'agendamentos', ${stages})::text;`),
  );
}

describe("0156 · the board mounted on onboarding", () => {
  it("the seeded funnel is born WITHOUT teaching the assistant how to go through it", () => {
    const { pipeline } = createTenant("inv-0156-seed");
    const row = lastLine(
      sql(`select count(*)::text || '|' || count(*) filter (where agent_stage_hint is not null)::text
             from public.crm_stages where pipeline_id = '${pipeline}'::uuid;`),
    );
    expect(row).toBe("8|0");
  });

  it("the seeded funnel and the one mounted in onboarding call the Business card (9080)", () => {
    const vocab = (pipeline: string) =>
      lastLine(
        sql(`select concat_ws('|', vocabulary->>'lead', vocabulary->>'deal', vocabulary->>'won', vocabulary->>'lost')
               from public.crm_pipelines where id = '${pipeline}'::uuid;`),
      );
    const { org, pipeline } = createTenant("inv-9080-vocab");
    expect(vocab(pipeline)).toBe("Contato|Negócio|Ganho|Perdido");
    expect(apply(org, pipeline)).toContain('"ok": true');
    expect(vocab(pipeline)).toBe("Contato|Negócio|Ganho|Perdido");
  });

  it("changes the entire board and teaches the destination of each column", () => {
    const { org, pipeline } = createTenant("inv-0156-troca");
    expect(apply(org, pipeline)).toContain('"ok": true');

    const state = lastLine(
      sql(`select p.name || ' :: ' ||
                  string_agg(s.name || '/' || coalesce(s.agent_stage_hint,'-'), ', ' order by s.position)
             from public.crm_stages s join public.crm_pipelines p on p.id = s.pipeline_id
            where p.id = '${pipeline}'::uuid group by p.name;`),
    );
    expect(state).toBe(
      "Agendamentos :: Novo contato/new, Já respondi/contacted, Consulta marcada/won, Não vai marcar/lost",
    );
  });

  it("is atomic: a failed INSERT does not leave the funnel without any column", () => {
    const { org, pipeline } = createTenant("inv-0156-atomica");
    const invalido = `'[
      {"nome":"A","slug":"a_a","position":1000,"is_won":true,"is_lost":false,"agent_stage_hint":"won"},
      {"nome":"B","slug":"b_b","position":2000,"is_won":true,"is_lost":false,"agent_stage_hint":"won"}
    ]'::jsonb`;



    let levantou = false;
    try {
      apply(org, pipeline, invalido);
    } catch {
      levantou = true;
    }
    expect(levantou, "o banco precisa recusar dois ganhos no mesmo funil").toBe(true);


    expect(
      lastLine(sql(`select count(*)::text from public.crm_stages where pipeline_id='${pipeline}'::uuid;`)),
    ).toBe("8");
  });

  it("refuse funnel from ANOTHER organization", () => {


    const a = createTenant("inv-0156-org-a");
    const b = createTenant("inv-0156-org-b");
    expect(apply(a.org, b.pipeline)).toContain("funil_nao_encontrado");

    expect(
      lastLine(sql(`select count(*)::text from public.crm_stages where pipeline_id='${b.pipeline}'::uuid;`)),
    ).toBe("8");
  });

  it("refuse funnel that already has business — instead of letting RESTRICT blow up", () => {
    const { org, pipeline } = createTenant("inv-0156-com-negocio");
    sql(`
      insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, position_in_stage)
      select '${org}'::uuid, '${pipeline}'::uuid, s.id, 'Cliente de prova', 1000
        from public.crm_stages s
       where s.pipeline_id = '${pipeline}'::uuid order by s.position limit 1;
    `);
    const r = apply(org, pipeline);
    expect(r).toContain("funil_com_negocios");
    expect(r).toContain('"quantos": 1');
  });

  it("refuses when a step is the destination of a webhook source — the cascade that deletes silently", () => {
    const { org, pipeline } = createTenant("inv-0156-webhook");
    sql(`
      insert into public.webhook_sources
        (organization_id, name, path_token, default_pipeline_id, default_stage_id)
      select '${org}'::uuid, 'Formulário do site', 'inv-0156-form-site',
             '${pipeline}'::uuid, s.id
        from public.crm_stages s where s.pipeline_id = '${pipeline}'::uuid
       order by s.position limit 1;
    `);
    expect(apply(org, pipeline)).toContain("etapa_em_uso_por_webhook");

    expect(
      lastLine(sql(`select count(*)::text from public.webhook_sources where organization_id='${org}'::uuid;`)),
    ).toBe("1");
  });

  it("is not reachable by the key that goes to the browser", () => {
    const who = sql(`
      select coalesce(string_agg(g, ','), '(ninguem)') from (
        select unnest(array['anon','authenticated','public']) g
      ) r where has_function_privilege(
        g, 'public.fn_aplicar_quadro_do_onboarding(uuid,uuid,text,text,jsonb)', 'EXECUTE');
    `);
    expect(lastLine(who)).toBe("(ninguem)");
  });
});
