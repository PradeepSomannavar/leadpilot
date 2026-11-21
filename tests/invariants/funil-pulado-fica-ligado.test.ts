import { describe, expect, it } from "vitest";

import { sql, lastLine } from "./gov-helpers";

/** Um tenant com o funil que `trg_seed_default_pipeline_for_org` semeia. */
function criarTenant(slug: string): { org: string; pipeline: string } {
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

function pularOPassoDoFunil(org: string): void {
  sql(`
    update public.organizations
       set onboarding_state = coalesce(onboarding_state, '{}'::jsonb)
                              || '{"funil":{"skipped":true}}'::jsonb
     where id = '${org}'::uuid;
  `);
}

/** `total|quantas_com_hint` — a mesma régua da 0156. */
function quadro(pipeline: string): string {
  return lastLine(
    sql(`
      select count(*)::text || '|' ||
             count(*) filter (where agent_stage_hint is not null)::text
        from public.crm_stages where pipeline_id = '${pipeline}'::uuid;
    `),
  );
}

describe("2451 · quem pula o passo do funil não fica com o agente mudo", () => {
  it("a organização que pulou termina com as etapas semeadas ligadas", () => {
    const { org, pipeline } = criarTenant("inv-2451-pulado");

    // A precondição do defeito: nasce mudo, como a medição da 0156.
    expect(quadro(pipeline)).toBe("8|0");

    pularOPassoDoFunil(org);

    // O pulo fica registrado (sem isto o caso mediria "não fez nada").
    expect(
      lastLine(
        sql(`select coalesce(onboarding_state->'funil'->>'skipped', '(ausente)')
              from public.organizations where id = '${org}'::uuid;`),
      ),
    ).toBe("true");

    // E o funil semeado nasce ligado: 8 colunas, 3 com passo do agente.
    expect(quadro(pipeline)).toBe("8|3");
  });

  it("liga o passo que a coluna significa, e só esse", () => {
    const { org, pipeline } = criarTenant("inv-2451-mapeamento");
    pularOPassoDoFunil(org);

    const estado = lastLine(
      sql(`
        select string_agg(name || '/' || coalesce(agent_stage_hint, '-'), ', '
                         order by position)
          from public.crm_stages where pipeline_id = '${pipeline}'::uuid;
      `),
    );
    expect(estado).toBe(
      "Carrinho abandonado/-, Aguardando pagamento/negotiating, Pago/won, " +
        "Em separação/-, Enviado/-, Entregue/-, Pós-venda/-, Cancelado/lost",
    );

    // A régua que a tela do agente lê (`coberturaDoFunil`): com 'negotiating'
    // apontado, `mudo` vira false — é o alarme que tinha de sumir.
    const cobertura = lastLine(
      sql(`
        select count(*) filter (
                 where agent_stage_hint in ('new','contacted','qualifying',
                                            'qualified','negotiating')
               )::text
          from public.crm_stages where pipeline_id = '${pipeline}'::uuid;
      `),
    );
    expect(cobertura).toBe("1");
  });

  it("o funil de quem NÃO pulou continua como a 0156 deixou — e é só dele", () => {
    // Isolamento de tenant: o pular de A não pode mexer em B, que ainda está
    // no caminho normal do wizard.
    const a = criarTenant("inv-2451-isol-a");
    const b = criarTenant("inv-2451-isol-b");

    pularOPassoDoFunil(a.org);

    expect(quadro(a.pipeline)).toBe("8|3");
    expect(quadro(b.pipeline)).toBe("8|0");
  });

  it("pular de novo é idempotente: nada muda e nada duplica", () => {
    const { org, pipeline } = criarTenant("inv-2451-idempotente");
    pularOPassoDoFunil(org);
    pularOPassoDoFunil(org);

    expect(quadro(pipeline)).toBe("8|3");
    expect(
      lastLine(
        sql(`select count(*)::text from public.crm_stages
              where pipeline_id = '${pipeline}'::uuid;`),
      ),
    ).toBe("8");
  });
});

describe("2451 · o pulo não reescreve o que alguém já mapeou", () => {
  it("hint manual na própria etapa é preservado", () => {
    const { org, pipeline } = criarTenant("tri-2663-manual");
    sql(`update public.crm_stages set agent_stage_hint = 'qualified'
          where pipeline_id = '${pipeline}'::uuid and slug = 'aguardando_pagamento';`);
    pularOPassoDoFunil(org);
    expect(
      lastLine(sql(`select string_agg(slug || '/' || coalesce(agent_stage_hint,'-'), ',' order by position)
                     from public.crm_stages where pipeline_id = '${pipeline}'::uuid;`)),
    ).toBe("carrinho_abandonado/-,aguardando_pagamento/qualified,pago/won,em_separacao/-,enviado/-,entregue/-,pos_venda/-,cancelado/lost");
  });

  it("passo já ocupado por outra etapa: o pulo não levanta erro e não duplica", () => {
    const { org, pipeline } = criarTenant("tri-2663-colisao");
    sql(`update public.crm_stages set agent_stage_hint = 'negotiating'
          where pipeline_id = '${pipeline}'::uuid and slug = 'enviado';`);
    pularOPassoDoFunil(org);
    expect(
      lastLine(sql(`select coalesce(onboarding_state->'funil'->>'skipped','(ausente)') from public.organizations where id='${org}'::uuid;`)),
    ).toBe("true");
    expect(
      lastLine(sql(`select string_agg(slug || '/' || coalesce(agent_stage_hint,'-'), ',' order by position)
                     from public.crm_stages where pipeline_id = '${pipeline}'::uuid;`)),
    ).toBe("carrinho_abandonado/-,aguardando_pagamento/-,pago/won,em_separacao/-,enviado/negotiating,entregue/-,pos_venda/-,cancelado/lost");
  });

  it("Pago que deixou de ser etapa de ganho não recebe won", () => {
    const { org, pipeline } = criarTenant("tri-2663-semganho");
    sql(`update public.crm_stages set is_won = false
          where pipeline_id = '${pipeline}'::uuid and slug = 'pago';`);
    pularOPassoDoFunil(org);
    expect(quadro(pipeline)).toBe("8|2");
  });
});
