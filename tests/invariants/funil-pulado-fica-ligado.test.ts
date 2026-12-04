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

function skipStepOfPipeline(org: string): void {
  sql(`
    update public.organizations
       set onboarding_state = coalesce(onboarding_state, '{}'::jsonb)
                              || '{"funil":{"skipped":true}}'::jsonb
     where id = '${org}'::uuid;
  `);
}


function board(pipeline: string): string {
  return lastLine(
    sql(`
      select count(*)::text || '|' ||
             count(*) filter (where agent_stage_hint is not null)::text
        from public.crm_stages where pipeline_id = '${pipeline}'::uuid;
    `),
  );
}

describe("2451 · whoever skips the funnel step does not get the mute agent", () => {
  it("the skipped organization ends with the seeded steps linked", () => {
    const { org, pipeline } = createTenant("inv-2451-pulado");


    expect(board(pipeline)).toBe("8|0");

    skipStepOfPipeline(org);


    expect(
      lastLine(
        sql(`select coalesce(onboarding_state->'funil'->>'skipped', '(ausente)')
              from public.organizations where id = '${org}'::uuid;`),
      ),
    ).toBe("true");


    expect(board(pipeline)).toBe("8|3");
  });

  it("connects the step that the column means, and only that", () => {
    const { org, pipeline } = createTenant("inv-2451-mapeamento");
    skipStepOfPipeline(org);

    const state = lastLine(
      sql(`
        select string_agg(name || '/' || coalesce(agent_stage_hint, '-'), ', '
                         order by position)
          from public.crm_stages where pipeline_id = '${pipeline}'::uuid;
      `),
    );
    expect(state).toBe(
      "Carrinho abandonado/-, Aguardando pagamento/negotiating, Pago/won, " +
        "Em separação/-, Enviado/-, Entregue/-, Pós-venda/-, Cancelado/lost",
    );



    const coverage = lastLine(
      sql(`
        select count(*) filter (
                 where agent_stage_hint in ('new','contacted','qualifying',
                                            'qualified','negotiating')
               )::text
          from public.crm_stages where pipeline_id = '${pipeline}'::uuid;
      `),
    );
    expect(coverage).toBe("1");
  });

  it("the funnel of those who DIDN’T jump continues as 0156 left it — and it’s just theirs", () => {


    const a = createTenant("inv-2451-isol-a");
    const b = createTenant("inv-2451-isol-b");

    skipStepOfPipeline(a.org);

    expect(board(a.pipeline)).toBe("8|3");
    expect(board(b.pipeline)).toBe("8|0");
  });

  it("jumping again is idempotent: nothing changes and nothing duplicates", () => {
    const { org, pipeline } = createTenant("inv-2451-idempotente");
    skipStepOfPipeline(org);
    skipStepOfPipeline(org);

    expect(board(pipeline)).toBe("8|3");
    expect(
      lastLine(
        sql(`select count(*)::text from public.crm_stages
              where pipeline_id = '${pipeline}'::uuid;`),
      ),
    ).toBe("8");
  });
});

describe("2451 · the jump does not rewrite what someone has already mapped", () => {
  it("manual hint in the step itself is preserved", () => {
    const { org, pipeline } = createTenant("tri-2663-manual");
    sql(`update public.crm_stages set agent_stage_hint = 'qualified'
          where pipeline_id = '${pipeline}'::uuid and slug = 'aguardando_pagamento';`);
    skipStepOfPipeline(org);
    expect(
      lastLine(sql(`select string_agg(slug || '/' || coalesce(agent_stage_hint,'-'), ',' order by position)
                     from public.crm_stages where pipeline_id = '${pipeline}'::uuid;`)),
    ).toBe("carrinho_abandonado/-,aguardando_pagamento/qualified,pago/won,em_separacao/-,enviado/-,entregue/-,pos_venda/-,cancelado/lost");
  });

  it("step already occupied by another step: the jump does not raise an error and does not double", () => {
    const { org, pipeline } = createTenant("tri-2663-colisao");
    sql(`update public.crm_stages set agent_stage_hint = 'negotiating'
          where pipeline_id = '${pipeline}'::uuid and slug = 'enviado';`);
    skipStepOfPipeline(org);
    expect(
      lastLine(sql(`select coalesce(onboarding_state->'funil'->>'skipped','(ausente)') from public.organizations where id='${org}'::uuid;`)),
    ).toBe("true");
    expect(
      lastLine(sql(`select string_agg(slug || '/' || coalesce(agent_stage_hint,'-'), ',' order by position)
                     from public.crm_stages where pipeline_id = '${pipeline}'::uuid;`)),
    ).toBe("carrinho_abandonado/-,aguardando_pagamento/-,pago/won,em_separacao/-,enviado/negotiating,entregue/-,pos_venda/-,cancelado/lost");
  });

  it("Payment that is no longer an earning stage does not receive a won", () => {
    const { org, pipeline } = createTenant("tri-2663-semganho");
    sql(`update public.crm_stages set is_won = false
          where pipeline_id = '${pipeline}'::uuid and slug = 'pago';`);
    skipStepOfPipeline(org);
    expect(board(pipeline)).toBe("8|2");
  });
});
