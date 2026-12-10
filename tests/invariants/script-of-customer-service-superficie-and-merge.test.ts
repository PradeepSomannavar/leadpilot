import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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

const TRIES = `
  create or replace function pg_temp.tenta(q text) returns text language plpgsql as $f$
  begin execute q; return 'ok'; exception when others then return sqlstate; end $f$;`;


function tries(command: string): string {
  return last(sql(`${TRIES} select pg_temp.tenta($q$ ${command} $q$);`));
}


function triesHow(user: string, command: string): string {
  return last(
    sql(`
      ${TRIES}
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', false);
      select pg_temp.tenta($q$ ${command} $q$);
    `),
  );
}

const ORG = "03941000-0000-4000-8000-00000000000a";
const ADMIN = "03941000-1111-4000-8000-00000000000a";
const VIEWER = "03941000-1111-4000-8000-0000000000fa";
const SCRIPT = "03941000-3333-4000-8000-00000000000a";
const VERSION = "03941000-4444-4000-8000-00000000000a";
const FOLLOWUP = "03941000-3333-4000-8000-0000000000fa";
const WITHOUT_NONO = "03941000-5555-4000-8000-000000000012";
const WITH_NONO = "03941000-5555-4000-8000-000000000013";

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

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'roteiro-fusao-admin@invariant.test'), ('${VIEWER}', 'roteiro-fusao-viewer@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'roteiro-0394-fusao', 'Roteiro Fusão', 'Roteiro Fusão');
    insert into public.user_organizations (organization_id, user_id, role, accepted_at) values
      ('${ORG}', '${ADMIN}', 'admin', now()), ('${ORG}', '${VIEWER}', 'viewer', now());
    -- O follow-up fica com o gatilho padrão (manual): um gatilho de silêncio ATIVO
    -- aqui seria varrido pelos outros invariantes que rodam no mesmo banco.
    insert into public.followup_flow_pointers (id, organization_id, name, status, surface) values
      ('${SCRIPT}', '${ORG}', 'Cadastro', 'active', 'atendimento'),
      ('${FOLLOWUP}', '${ORG}', 'Retomada', 'active', 'followup');
    insert into public.followup_flow_versions (id, organization_id, pointer_id, graph)
      values ('${VERSION}', '${ORG}', '${SCRIPT}', '${GRAPH}'::jsonb);
    update public.followup_flow_pointers set active_version_id = '${VERSION}' where id = '${SCRIPT}';
  `);
});

describe("immutable surface and script only with manual trigger", () => {
  it("positive control: admin REACHES line — changes name; the viewer does not write (0489)", () => {
    triesHow(VIEWER, `update public.followup_flow_pointers set name = 'Retomada viewer' where id = '${FOLLOWUP}'`);
    expect(sql(`select name from public.followup_flow_pointers where id = '${FOLLOWUP}';`)).toBe("Retomada");
    expect(
      triesHow(ADMIN, `update public.followup_flow_pointers set name = 'Retomada 2' where id = '${FOLLOWUP}'`),
    ).toBe("ok");
    expect(sql(`select name from public.followup_flow_pointers where id = '${FOLLOWUP}';`)).toBe("Retomada 2");
  });

  it("⭐ not even anyone who passes through RLS takes a follow-up flow to 'service' (23514)", () => {
    expect(
      triesHow(ADMIN, `update public.followup_flow_pointers set surface = 'atendimento' where id = '${FOLLOWUP}'`),
    ).toBe("23514");
    expect(sql(`select surface from public.followup_flow_pointers where id = '${FOLLOWUP}';`)).toBe("followup");
  });

  it("Neither the admin nor the bank owner returns a script for follow-up", () => {
    expect(triesHow(ADMIN, `update public.followup_flow_pointers set surface = 'followup' where id = '${SCRIPT}'`)).toBe("23514");
    expect(tries(`update public.followup_flow_pointers set surface = 'followup' where id = '${SCRIPT}'`)).toBe("23514");
  });

  it("⭐ published script does not exchange Manual for Silence (the trigger PATCH)", () => {
    expect(
      tries(`update public.followup_flow_pointers
               set trigger_config = '{"kind":"silence","params":{"threshold_minutes":60}}'::jsonb
             where id = '${SCRIPT}'`),
    ).toBe("23514");
  });

  it("scripts are not born with a clock trigger", () => {
    expect(
      tries(`insert into public.followup_flow_pointers (organization_id, name, surface, trigger_config)
             values ('${ORG}', 'Roteiro de silêncio', 'atendimento', '{"kind":"silence","params":{"threshold_minutes":60}}'::jsonb)`),
    ).toBe("23514");
  });
});

describe("merge by ninth digit with live script in both contacts (update.sh)", () => {
  function commandsOfBaseline(): string {
    const text = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const scriptLocal = text.indexOf("-- Roteiro de atendimento vivo ('coletando', 0394): UM por contato");
    const followup = text.lastIndexOf(
      "update public.followup_enrollments e\n   set status = 'cancelled', cancel_reason = 'nono_digito_merge'",
      scriptLocal,
    );
    const reaponta =
      "update public.followup_enrollments t set contact_id = c.is_merged_into from public.contacts c where t.contact_id = c.id and c.is_merged_into is not null;";
    const end = text.indexOf(reaponta, scriptLocal);
    expect(followup).toBeGreaterThan(0);
    expect(scriptLocal).toBeGreaterThan(followup);
    expect(end).toBeGreaterThan(scriptLocal);
    const dedupFollowup = text.slice(followup, text.indexOf(";\n", followup) + 1);
    return [dedupFollowup, text.slice(scriptLocal, end + reaponta.length)].join("\n");
  }

  function eventsOfCancellation(): string {
    return sql(`
      select count(*) from public.followup_enrollment_events ev
        join public.followup_enrollments e on e.id = ev.enrollment_id
       where e.contact_id = '${WITH_NONO}' and ev.event_type = 'roteiro_cancelado';`);
  }

  it("⭐ the newest itinerary remains, the surplus is closed with an event, and the reappointment does not give 23505", () => {
    sql(`
      insert into public.contacts (id, organization_id, name, phone_number) values
        ('${WITHOUT_NONO}', '${ORG}', 'Contato 12', '+551188887777'),
        ('${WITH_NONO}', '${ORG}', 'Contato 13', '+5511988887777');
      insert into public.followup_enrollments
        (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, started_at)
      values
        ('${ORG}', '${SCRIPT}', '${VERSION}', '${WITHOUT_NONO}', 't', 'coletando', null, now() - interval '2 days'),
        ('${ORG}', '${SCRIPT}', '${VERSION}', '${WITH_NONO}', 't', 'coletando', null, now() - interval '1 day');
      update public.contacts set is_merged_into = '${WITH_NONO}', merged_at = now() where id = '${WITHOUT_NONO}';
    `);
    sql(commandsOfBaseline());
    expect(
      sql(`select count(*) from public.followup_enrollments where contact_id = '${WITH_NONO}' and status = 'coletando';`),
    ).toBe("1");
    expect(
      sql(`select count(*) from public.followup_enrollments
            where contact_id = '${WITH_NONO}' and status = 'cancelled' and cancel_reason = 'nono_digito_merge'
              and started_at < now() - interval '36 hours';`),
    ).toBe("1");
    expect(eventsOfCancellation()).toBe("1");
  });

  it("reapplying (the next update.sh) doesn't change anything", () => {
    sql(commandsOfBaseline());
    expect(eventsOfCancellation()).toBe("1");
    expect(
      sql(`select count(*) from public.followup_enrollments where contact_id = '${WITH_NONO}' and status = 'coletando';`),
    ).toBe("1");
  });
});
