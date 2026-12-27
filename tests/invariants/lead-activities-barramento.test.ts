import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;

function psql(script: string, stopOnError = true): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      ...(stopOnError ? ["-v", "ON_ERROR_STOP=1"] : []),
      "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}


function constraintViolada(script: string): string {
  try {
    execFileSync(
      "docker",
      ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
      { input: script, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (err) {
    const stderr = String((err as { stderr?: Buffer }).stderr ?? "");
    return /violates check constraint "([^"]+)"/.exec(stderr)?.[1] ?? stderr.slice(0, 200);
  }
  return "(nenhum erro — o banco ACEITOU o estado incoerente)";
}

const ORG = "0071aaaa-0000-4000-8000-000000000001";
const PIPELINE = "0071aaaa-3333-4000-8000-000000000001";
const STAGE = "0071aaaa-4444-4000-8000-00000000000a";
const STAGE_B = "0071aaaa-4444-4000-8000-00000000000b";
const LEAD = "0071aaaa-5555-4000-8000-000000000001";
const AGENT = "0071aaaa-2222-4000-8000-000000000001";
const ATIV_LEGADA = "0071aaaa-6666-4000-8000-000000000001";
const ATIVIAWITHOUTLASTRO = "0071aaaa-6666-4000-8000-000000000002";

beforeAll(() => {
  psql(`
    insert into organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'org-0071', 'Org 0071', 'Org 0071') on conflict (id) do nothing;

    insert into ai_agents (id, organization_id, name, system_prompt)
    values ('${AGENT}', '${ORG}', 'Bot 0071', 'prompt') on conflict (id) do nothing;

    insert into crm_pipelines (id, organization_id, name, slug)
    values ('${PIPELINE}', '${ORG}', 'Pipeline 0071', 'pipeline-0071') on conflict (id) do nothing;

    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ('${STAGE}', '${ORG}', '${PIPELINE}', 'Etapa A', 'etapa-a', 1000),
      ('${STAGE_B}', '${ORG}', '${PIPELINE}', 'Etapa B', 'etapa-b', 2000)
    on conflict (id) do nothing;

    insert into crm_leads (id, organization_id, pipeline_id, stage_id, title)
    values ('${LEAD}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Lead 0071')
    on conflict (id) do nothing;

    -- Linhas "legadas": como o banco ficava ANTES da 0071 — o que se sabia do
    -- ator morava só dentro de metadata (lib/ai/handoff/orchestrator.ts).
    insert into crm_lead_activities
      (id, organization_id, lead_id, type, source_module, actor_kind, reason, evidence, metadata)
    values
      ('${ATIV_LEGADA}', '${ORG}', '${LEAD}', 'handoff_triggered', 'ai', null, null, null,
       '{"actor_kind":"system","reason":"palavra-chave de handoff","run_ids":["11111111-1111-4111-8111-111111111111"]}'::jsonb),
      ('${ATIVIAWITHOUTLASTRO}', '${ORG}', '${LEAD}', 'note_added', 'ai', null, null, null,
       '{"actor_kind":"ai","reason":"achismo sem execução registrada"}'::jsonb)
    on conflict (id) do update set actor_kind = null, reason = null, evidence = null;
  `);



  psql(readFileSync("supabase/migrations/20260725010000_0071_crm_lead_activities_barramento.sql", "utf8"));
  psql(readFileSync("supabase/migrations/20260725020000_0072_activity_evidence_llm_call_ids.sql", "utf8"));
});

describe("0071 — backfill does not erase what was already known", () => {
  it("actor_kind and reason go up from metadata to columns", () => {
    expect(
      psql(`select actor_kind || '|' || reason from crm_lead_activities where id='${ATIV_LEGADA}';`),
    ).toBe("system|palavra-chave de handoff");
  });

  it("the ballast that existed in metadata becomes evidence (it is not invented)", () => {
    expect(
      psql(`select jsonb_array_length(evidence->'run_ids') from crm_lead_activities where id='${ATIV_LEGADA}';`),
    ).toBe("1");
  });

  it("line marked 'ai' WITHOUT ballast degrades to 'system' and maintains reason", () => {


    expect(
      psql(`select actor_kind || '|' || reason from crm_lead_activities where id='${ATIVIAWITHOUTLASTRO}';`),
    ).toBe("system|achismo sem execução registrada");
  });
});

describe("0071 — the bank demands support from whoever claims to be the AI", () => {
  const insert = (kind: string, evidence: string) => `
    insert into crm_lead_activities (organization_id, lead_id, type, source_module, actor_kind, evidence)
    values ('${ORG}', '${LEAD}', 'teste', 'ai', '${kind}', ${evidence});`;

  it("then without any evidence it is rejected", () => {
    expect(constraintViolada(insert("ai", "null"))).toBe("crm_lead_activities_ai_needs_evidence");
  });

  it("ai with EMPTY run_ids is rejected (the `evidence ? 'run_ids'` hole)", () => {
    expect(constraintViolada(insert("ai", `'{"run_ids":[]}'::jsonb`))).toBe(
      "crm_lead_activities_ai_needs_evidence",
    );
  });

  it("then with run_ids filled in it passes", () => {
    psql(insert("ai", `'{"run_ids":["22222222-2222-4222-8222-222222222222"]}'::jsonb`));
    expect(
      psql(`select count(*) from crm_lead_activities where actor_kind='ai' and lead_id='${LEAD}';`),
    ).toBe("1");
  });

  it("then with trace_ids it also passes — either one supports", () => {
    psql(insert("ai", `'{"trace_ids":["33333333-3333-4333-8333-333333333333"]}'::jsonb`));
    expect(
      psql(`select count(*) from crm_lead_activities where actor_kind='ai' and lead_id='${LEAD}';`),
    ).toBe("2");
  });

  it("system, rule, user and contact do not need ballast", () => {
    for (const kind of ["system", "rule", "user", "contact"]) {
      psql(insert(kind, "null"));
    }
    expect(
      psql(`select count(*) from crm_lead_activities where actor_kind in ('system','rule','user','contact') and lead_id='${LEAD}';`),
    ).toBe("6");
  });

  it("'lead' is not an actor: the business does not speak, the person speaks ('contact')", () => {
    expect(constraintViolada(insert("lead", "null"))).toBe("crm_lead_activities_actor_kind_check");
  });
});

describe("0071 — stage_changed_at stamps entry into the stage, and only it", () => {
  it("change stage recarimba", () => {
    const before = psql(`select stage_changed_at from crm_leads where id='${LEAD}';`);
    psql(`update crm_leads set stage_id='${STAGE_B}' where id='${LEAD}';`);
    const after = psql(`select stage_changed_at from crm_leads where id='${LEAD}';`);
    expect(after).not.toBe(before);
  });

  it("changing ANYTHING else doesn't re-stamp — otherwise the clock would lie", () => {
    const before = psql(`select stage_changed_at from crm_leads where id='${LEAD}';`);
    psql(`update crm_leads set title='Lead 0071 renomeado' where id='${LEAD}';`);
    expect(psql(`select stage_changed_at from crm_leads where id='${LEAD}';`)).toBe(before);
  });
});

describe("0071 — realtime", () => {
  it("crm_lead_activities is published (the dossier signs filtered by lead_id)", () => {
    expect(
      psql(`select count(*) from pg_publication_tables where pubname='supabase_realtime' and tablename='crm_lead_activities';`),
    ).toBe("1");
  });

  it("crm_leads remains published — this is how the board receives the card moving", () => {
    expect(
      psql(`select count(*) from pg_publication_tables where pubname='supabase_realtime' and tablename='crm_leads';`),
    ).toBe("1");
  });
});

describe("0071 — LGPD: why it dies together, the ballast remains", () => {
  const CONTACT = "0071aaaa-7777-4000-8000-000000000001";
  const LEAD_PII = "0071aaaa-5555-4000-8000-000000000002";
  const ATIV_PII = "0071aaaa-6666-4000-8000-000000000003";

  beforeAll(() => {
    psql(`
      insert into contacts (id, organization_id, name, display_name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Fulano de Tal', 'Fulano', '+5511999990000')
      on conflict (id) do nothing;

      insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
      values ('${LEAD_PII}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Negócio do Fulano', '${CONTACT}')
      on conflict (id) do nothing;

      -- reason com PII (é texto livre exibido na timeline) e evidence com ids.
      insert into crm_lead_activities
        (id, organization_id, lead_id, contact_id, type, source_module, actor_kind, reason, evidence)
      values ('${ATIV_PII}', '${ORG}', '${LEAD_PII}', '${CONTACT}', 'note_added', 'ai', 'ai',
              'cliente pediu retorno no celular da esposa, 11 99999-0000',
              '{"run_ids":["44444444-4444-4444-8444-444444444444"]}'::jsonb)
      on conflict (id) do update set
        reason = 'cliente pediu retorno no celular da esposa, 11 99999-0000',
        evidence = '{"run_ids":["44444444-4444-4444-8444-444444444444"]}'::jsonb;
    `);
    psql(`select fn_lgpd_cascade_redact_contact('${ORG}'::uuid, '${CONTACT}'::uuid, gen_random_uuid());`);
  });

  it("reason becomes null — free text in the timeline can carry PII", () => {
    expect(psql(`select coalesce(reason, '(null)') from crm_lead_activities where id='${ATIV_PII}';`))
      .toBe("(null)");
  });

  it("evidence SURVIVE — these are execution ids, not personal data", () => {
    expect(psql(`select jsonb_array_length(evidence->'run_ids') from crm_lead_activities where id='${ATIV_PII}';`))
      .toBe("1");
  });

  it("actor_kind survives: whoever acted is not PII, and adding it would erase the audit", () => {
    expect(psql(`select actor_kind from crm_lead_activities where id='${ATIV_PII}';`)).toBe("ai");
  });

  it("the rest of the cascade continued to work (payload/metadata reset, contact anonymized)", () => {
    expect(psql(`select payload::text || '|' || metadata::text from crm_lead_activities where id='${ATIV_PII}';`))
      .toBe("{}|{}");
    expect(psql(`select is_anonymized from contacts where id='${CONTACT}';`)).toBe("t");
  });
});
