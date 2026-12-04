import { beforeAll, describe, expect, it } from "vitest";

import { GOV_LEAD, GOV_MANAGER, GOV_ORG, GOV_VIEWER, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";

const RESERVED = ["lead.won", "lead.lost", "lead.reopened", "lead.assigned"] as const;

function session(user: string, body: string): string {
  return `
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${user}"}', true) is not null;
    ${body}
    rollback;`;
}

function emitsByEmitEvent(type: string): string {
  return `select 'EMITIU:' || public.emit_event('${type}', 'crm_lead', '${GOV_LEAD}'::uuid,
    '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);`;
}

function errorOf(script: string): string | null {
  try {
    sql(script);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

beforeAll(() => {
  seedGov();
});

describe("business outcome events are business triggers", () => {
  it.each(RESERVED)("a member does NOT emit %s by emit_event — 42501", (type) => {
    const error = errorOf(session(GOV_VIEWER, emitsByEmitEvent(type)));
    expect(error, `um viewer emitiu ${type} SEM erro`).not.toBeNull();

    expect(error).toContain("reserved_message_received");
  });

  it("nor by fn_log_event, which delegates to emit_event", () => {
    const error = errorOf(
      session(
        GOV_VIEWER,
        `select 'EMITIU:' || public.fn_log_event('${GOV_ORG}'::uuid, 'lead.won',
          jsonb_build_object('lead_id', '${GOV_LEAD}'));`,
      ),
    );
    expect(error, "fn_log_event emitiu lead.won SEM erro").not.toBeNull();
    expect(error).toContain("reserved_message_received");
  });

  it("CONTROL: the SAME viewer emits lead.stage_changed, which the move route emits across the session", () => {


    expect(sql(session(GOV_VIEWER, emitsByEmitEvent("lead.stage_changed")))).toContain("EMITIU:");
  });

  it("winning the business for the session continues issuing lead.won — and the window then closes", () => {
    const output = sql(
      session(
        GOV_MANAGER,
        `update public.crm_leads set status = 'won', closed_at = now() where id = '${GOV_LEAD}';
         reset role;
         select 'GANHOS:' || count(*) from public.event_log
          where organization_id = '${GOV_ORG}' and event_type = 'lead.won' and entity_id = '${GOV_LEAD}';
         set local role authenticated;
         do $$ begin
           perform public.emit_event('lead.won', 'crm_lead', '${GOV_LEAD}'::uuid,
             '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);
           perform set_config('teste.janela', 'aberta', true);
         exception when insufficient_privilege then
           perform set_config('teste.janela', 'fechada', true);
         end $$;
         select 'JANELA:' || current_setting('teste.janela');`,
      ),
    );
    expect(output).toContain("GANHOS:1");
    expect(output).toContain("JANELA:fechada");
  });

  it("the server (without session) continues issuing lead.won", () => {
    const output = sql(`
      begin;
      ${emitsByEmitEvent("lead.won")}
      rollback;`);
    expect(output).toContain("EMITIU:");
  });
});

describe("the outcome bears the mark of the assisted mode when the writing bears it", () => {
  function gainsWith(headers: string | null): string {
    return sql(
      session(
        GOV_MANAGER,
        `${headers === null ? "" : `select set_config('request.headers', '${headers}', true) is not null;`}
         update public.crm_leads set status = 'won', closed_at = now() where id = '${GOV_LEAD}';
         reset role;
         select 'MARCA:' || coalesce(metadata ->> 'actor_operation_mode', 'nenhuma') from public.event_log
          where organization_id = '${GOV_ORG}' and event_type = 'lead.won' and entity_id = '${GOV_LEAD}'
          order by created_at desc limit 1;`,
      ),
    );
  }

  it("with the assisted header, lead.won is marked", () => {
    expect(gainsWith('{"x-actor-operation-mode":"assisted"}')).toContain("MARCA:assisted");
  });

  it("CONTROL: without header, or with another value, lead.won leaves without mark", () => {
    expect(gainsWith(null)).toContain("MARCA:nenhuma");
    expect(gainsWith('{"x-actor-operation-mode":"automatic"}')).toContain("MARCA:nenhuma");
  });
});
