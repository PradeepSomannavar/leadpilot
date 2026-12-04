import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { PROVEDORES_DO_MOLDE } from "@/lib/ai/molde-de-ia";
import { IDS_COM_CHAVE, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";

import { comoServidor, criarUsuarios, numero, tornarPlatformAdmin, uuid, valor } from "./cobranca-helpers";
import { sql } from "./gov-helpers";

const P = "a0de9096-0000-4000-8000";
const MOLD = uuid(P, 1);
const OTHER = uuid(P, 2);
const CRED = uuid(P, 3);
const OWNER = uuid(P, 4);
const AGENT = uuid(P, 5);
const MOLD_EMPTY = uuid(P, 6);
let sequence = 100;


function be(extraSettings?: Record<string, unknown>): string {
  const id = uuid(P, ++sequence);
  const settings = extraSettings ? `'${JSON.stringify(extraSettings)}'::jsonb` : "'{}'::jsonb";
  sql(
    comoServidor(`insert into public.organizations (id, slug, legal_name, display_name, status, settings)
       values ('${id}', 'molde-nova-${sequence}', 'Nova ${sequence}', 'Nova ${sequence}', 'active', ${settings})`),
  );
  return id;
}

function chooseMold(org: string | null): void {
  sql(`insert into public.platform_settings (id, molde_de_ia_org_id) values (1, ${org ? `'${org}'` : "null"})
       on conflict (id) do update set molde_de_ia_org_id = excluded.molde_de_ia_org_id;`);
}


function functions(org: string): string[] {
  const out = sql(`select purpose || '|' || provider || '|' || model_id || '|' || is_enabled
                          || '|' || (credential_id is null) || '|' || (base_url is null)
                     from public.ai_purpose_bindings where organization_id = '${org}' order by purpose;`);
  return out ? out.split("\n") : [];
}

function llm(org: string): string {
  return valor(`select coalesce(settings->'llm'->>'provider', '∅') || '|' || coalesce(settings->'llm'->>'default_model', '∅')
                  from public.organizations where id = '${org}';`);
}

function padraoOfProduct(): string {
  return valor(`select 'anthropic|' || coalesce((select model_id from public.ai_models
                   where provider = 'anthropic' and is_default_for_provider and deprecated_at is null limit 1),
                   'claude-sonnet-4-6');`);
}

function auditoriasOfMold(org: string): number {
  return numero(`select count(*) from public.api_audit_log
                  where organization_id = '${org}' and action = 'ai.molde_de_ia_aplicado';`);
}


function snapshot(except?: string): string {
  return valor(`select coalesce(md5(string_agg(organization_id || purpose || provider || model_id
                    || coalesce(credential_id::text, '') || coalesce(base_url, '') || is_enabled || updated_at,
                    ',' order by organization_id, purpose)), 'vazio')
                  from public.ai_purpose_bindings
                 where organization_id is distinct from ${except ? `'${except}'::uuid` : "null"};`);
}


const EXPECTED = [
  "compaction|openai|gpt-5.6-luna|true|true|true",
  "flush|openrouter|openai/gpt-5-mini|true|true|true",
  "sentiment_classify|anthropic|claude-haiku-5-5|false|true|true",
  "stage_classifier|anthropic|claude-haiku-4-5|true|true|true",
];

beforeAll(() => {
  criarUsuarios([[OWNER, "dono-molde-9096@invariant.test"]]);
  tornarPlatformAdmin(OWNER, "full", OWNER);
});

beforeEach(() => {
  sql(`
    update public.platform_settings set molde_de_ia_org_id = null where id = 1;
    delete from public.ai_agents where id = '${AGENT}';
    delete from public.ai_purpose_bindings where organization_id in ('${MOLD}', '${OTHER}', '${MOLD_EMPTY}');
    delete from public.ai_provider_credentials where id = '${CRED}';
    insert into public.organizations (id, slug, legal_name, display_name, status, settings) values
      ('${MOLD}', 'molde-9096', 'Molde LTDA', 'Molde', 'active',
        '{"llm": {"provider": "openai", "default_model": "gpt-5.6-luna", "enabled_models": ["gpt-5.6-luna"]},
          "jev": {"ligado": true, "aceite": true}}'::jsonb),
      ('${OTHER}', 'outra-9096', 'Outra LTDA', 'Outra', 'active', '{}'::jsonb),
      ('${MOLD_EMPTY}', 'molde-vazio-9096', 'Molde Vazio LTDA', 'Molde Vazio', 'active',
        '{"llm": {"provider": "google", "default_model": "gemini-2.5-flash"}}'::jsonb)
    on conflict (id) do update set settings = excluded.settings;
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4, is_active, validated_at)
      values ('${CRED}', '${MOLD}', 'openai', 'chave do molde', '\\x00', '\\x00', '\\x00', '1234', true, now());
    insert into public.ai_agents (id, organization_id, name, system_prompt) values
      ('${AGENT}', '${MOLD}', 'Agente do molde', 'prompt do molde');
    insert into public.ai_purpose_bindings (organization_id, purpose, provider, credential_id, model_id, base_url, is_enabled) values
      -- vão para a empresa nova
      ('${MOLD}', 'stage_classifier',  'anthropic',  null,      'claude-haiku-4-5',   null, true),
      ('${MOLD}', 'sentiment_classify','anthropic',  null,      'claude-haiku-5-5',   null, false),
      ('${MOLD}', 'compaction',        'openai',     '${CRED}', 'gpt-5.6-luna',       null, true),
      ('${MOLD}', 'flush',             'openrouter', null,      'openai/gpt-5-mini',  '  ', true),
      -- ficam de fora
      ('${MOLD}', 'checkpoint',        'openai',     null,      'gpt-x',  'https://gw.exemplo.test/v1', true),
      ('${MOLD}', 'visao_de_imagem',   'google',     null,      'gemini-2.5-flash',   null, true),
      ('${MOLD}', 'followup_classify', '${PROVEDOR_POR_ASSINATURA}', null, 'gpt-5-codex', null, true),
      ('${MOLD}', 'jailbreak_detect',  'typesafe',   null,      'jev-1',              null, true),
      ('${MOLD}', 'embedding_indexar', 'deepseek',   null,      'deepseek-chat',      null, true),
      -- a OUTRA tem as suas, que a cópia não pode tocar
      ('${OTHER}', 'stage_classifier',  'openai',     null,      'gpt-outra',          null, true),
      ('${MOLD_EMPTY}', 'visao_de_imagem', 'google', null,      'gemini-2.5-flash',   null, true);
  `);
});

describe("AI template of new companies (9096)", () => {
  it("control: the assembled template exists — without it, 'nothing copied' would be empty truth", () => {
    expect(numero(`select count(*) from public.ai_purpose_bindings where organization_id = '${MOLD}';`)).toBe(9);
    expect(llm(MOLD)).toBe("openai|gpt-5.6-luna");
  });

  it("⭐ without mold (the default): the new company is born as before — without functions and with the product standard", () => {
    const newValue = be();
    expect(functions(newValue)).toEqual([]);
    expect(llm(newValue)).toBe(padraoOfProduct());
    expect(auditoriasOfMold(newValue)).toBe(0);
  });

  it("no line in platform_settings (installation that never opened the screen): also as before", () => {
    sql(`delete from public.platform_settings where id = 1;`);
    const newValue = be();
    expect(functions(newValue)).toEqual([]);
    expect(llm(newValue)).toBe(padraoOfProduct());
  });

  it("⭐ with template: copies copiable functions, all with NULL credential_id and no address", () => {
    chooseMold(MOLD);
    const newValue = be();
    expect(functions(newValue)).toEqual(EXPECTED);
  });

  it("⭐ with template: the default for the new company (settings.llm) is that of the template — just provider and default_model", () => {
    chooseMold(MOLD);
    const newValue = be();
    expect(llm(newValue)).toBe("openai|gpt-5.6-luna");

    expect(valor(`select (settings->'llm' ? 'enabled_models')::text from public.organizations where id = '${newValue}';`)).toBe(
      "false",
    );
  });

  it("own address, signature, Jev, Google and DeepSeek are left out — none of these functions exist in the new", () => {
    chooseMold(MOLD);
    const newValue = be();
    expect(
      numero(`select count(*) from public.ai_purpose_bindings where organization_id = '${newValue}'
                and purpose in ('checkpoint','visao_de_imagem','followup_classify','jailbreak_detect','embedding_indexar');`),
    ).toBe(0);
  });

  it("⭐ the list of copied providers is EXACTLY MOLDE_PROVEDORS (the same as on the screen)", () => {

    const all = [...new Set([...IDS_COM_CHAVE, PROVEDOR_POR_ASSINATURA, "inventado"])];
    sql(`insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id) values
         ${all.map((p) => `('${MOLD}', 'sonda_${p}', '${p}', 'modelo-${p}')`).join(",\n         ")};`);
    chooseMold(MOLD);
    const newValue = be();
    const copied = sql(`select provider from public.ai_purpose_bindings
                           where organization_id = '${newValue}' and purpose like 'sonda\\_%' order by provider;`)
      .split("\n")
      .filter(Boolean);
    expect(copied).toEqual([...PROVEDORES_DO_MOLDE].sort());
  });

  it("whoever creates with an explicit standard keeps theirs; the functions come from the mold anyway", () => {
    chooseMold(MOLD);
    const newValue = be({ llm: { provider: "anthropic", default_model: "claude-escolhido" } });
    expect(llm(newValue)).toBe("anthropic|claude-escolhido");
    expect(functions(newValue)).toEqual(EXPECTED);
    expect(valor(`select (metadata->>'padrao_copiado') from public.api_audit_log
                   where organization_id = '${newValue}' and action = 'ai.molde_de_ia_aplicado';`)).toBe("false");
  });

  it("⭐ never copies credentials, Jev, agent or knowledge base", () => {
    chooseMold(MOLD);
    const newValue = be();
    expect(numero(`select count(*) from public.ai_provider_credentials where organization_id = '${newValue}';`)).toBe(0);
    expect(valor(`select (settings ? 'jev')::text from public.organizations where id = '${newValue}';`)).toBe("false");
    expect(numero(`select count(*) from public.ai_agents where organization_id = '${newValue}';`)).toBe(0);
    expect(numero(`select count(*) from public.ai_knowledge_sources where organization_id = '${newValue}';`)).toBe(0);
  });

  it("⭐ the effect is in the NEW COMPANY audit, with the mold and counts", () => {
    chooseMold(MOLD);
    const newValue = be();
    expect(auditoriasOfMold(newValue)).toBe(1);
    const goal = JSON.parse(
      valor(`select metadata::text from public.api_audit_log
              where organization_id = '${newValue}' and action = 'ai.molde_de_ia_aplicado';`),
    ) as Record<string, unknown>;
    expect(goal).toEqual({
      molde_org_id: MOLD,
      funcoes_copiadas: 4,
      funcoes_deixadas: 5,
      padrao_copiado: true,
      padrao: { provider: "openai", default_model: "gpt-5.6-luna" },
    });

    expect(auditoriasOfMold(MOLD)).toBe(0);
  });

  it("template with nothing copyable: the company is born as before and NOTHING is audited (round without effect)", () => {
    chooseMold(MOLD_EMPTY);
    const newValue = be();
    expect(functions(newValue)).toEqual([]);
    expect(llm(newValue)).toBe(padraoOfProduct());
    expect(auditoriasOfMold(newValue)).toBe(0);
  });

  it("⭐ the copy does not touch any other organization — not even the template", () => {
    chooseMold(MOLD);
    const before = snapshot();
    const newValue = be();
    expect(snapshot(newValue)).toBe(before);
    expect(functions(OTHER)).toEqual(["stage_classifier|openai|gpt-outra|true|true|true"]);
  });

  it("⭐ template deleted: the column returns to null and create company does not fail", () => {
    const efemero = uuid(P, 7);
    sql(`insert into public.organizations (id, slug, legal_name, display_name, status, settings)
           values ('${efemero}', 'molde-efemero-9096', 'Efêmero', 'Efêmero', 'active',
                   '{"llm": {"provider": "openai", "default_model": "gpt-5.6-luna"}}'::jsonb);
         insert into public.ai_purpose_bindings (organization_id, purpose, provider, model_id)
           values ('${efemero}', 'compaction', 'openai', 'gpt-5.6-luna');`);
    chooseMold(efemero);
    sql(`delete from public.organizations where id = '${efemero}';`);
    expect(valor(`select coalesce(molde_de_ia_org_id::text, 'nulo') from public.platform_settings where id = 1;`)).toBe(
      "nulo",
    );
    const newValue = be();
    expect(functions(newValue)).toEqual([]);
    expect(llm(newValue)).toBe(padraoOfProduct());
  });

  it("⭐ the path of Panel › Companies › Nova (fn_create_tenant_with_owner) is also born from the mold", () => {
    chooseMold(MOLD);
    const body = JSON.stringify({
      display_name: "Nova pela RPC",
      slug: "nova-pela-rpc-9096",
      owner_email: "dono-molde-9096@invariant.test",
    });
    const id = valor(
      comoServidor(
        `select public.fn_create_tenant_with_owner('${OWNER}', '${uuid(P, 900)}', '${body}'::jsonb, 'abcd')->>'id'`,
      ),
    );
    expect(functions(id)).toEqual(EXPECTED);
    expect(llm(id)).toBe("openai|gpt-5.6-luna");
    expect(auditoriasOfMold(id)).toBe(1);
  });

  it.each(["fn_llm_do_molde_de_ia", "fn_seed_org_llm_defaults", "fn_molde_de_ia_na_org_nova"])(
    "%s is neither anon executable nor authenticated (doctrine, item 9)",
    (fn) => {
      expect(
        valor(`select has_function_privilege('anon', 'public.${fn}()', 'EXECUTE')::text
                  || '|' || has_function_privilege('authenticated', 'public.${fn}()', 'EXECUTE')::text;`),
      ).toBe("false|false");
    },
  );

  it("the template column is FK for organizations with on delete set null (the deleted template case guarantee)", () => {
    expect(
      valor(`select confdeltype::text from pg_constraint
              where conrelid = 'public.platform_settings'::regclass and contype = 'f'
                and conkey = array[(select attnum from pg_attribute
                                     where attrelid = 'public.platform_settings'::regclass
                                       and attname = 'molde_de_ia_org_id')]::int2[];`),
    ).toBe("n");
  });
});
