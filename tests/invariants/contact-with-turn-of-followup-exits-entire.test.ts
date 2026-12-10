import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_MANAGER, GOV_ORG, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";


const N = "dddddddd-0000-4000-8000-000000000";

const CONTACT = `${N}011`;
const CONTACT_B = `${N}012`;
const CONTACTC = `${N}013`;

const CONV_B = `${N}022`;
const MSG_B = `${N}023`;
const CONV_C = `${N}032`;
const MSG_C = `${N}033`;
const CALENDAR = `${N}034`;

const VERSION = `${N}004`;
const POINTER = `${N}005`;

const ENROLL = `${N}016`;
const SHIFT = `${N}017`;
const EVENTA = `${N}018`;

const ENROLL_B = `${N}026`;
const SHIFT_B = `${N}027`;
const EVENTB = `${N}028`;

const FUNCTION = "fn_apagar_contato_com_historico";


function user(userId: string, script: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${script}
  `);
}

function stderrOf(userId: string, script: string): string {
  try {
    user(userId, script);
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? "");
  }
}

function count(byRow: string): number {
  return Number(lastLine(sql(byRow)));
}

function seed(): void {
  seedGov();
  sql(`
    -- A ficha que já passou por retorno automático: versão + ponteiro + inscrição,
    -- o turno em job_queue e o evento interno com idempotency_key 'nó:1' — os
    -- DOIS alvos dos gatilhos recusadores da issue.
    insert into public.followup_flow_versions (id, organization_id, graph)
      values ('${VERSION}', '${GOV_ORG}', '{"nodes":[],"edges":[]}')
      on conflict (id) do nothing;
    insert into public.followup_flow_pointers (id, organization_id, name, status, active_version_id)
      values ('${POINTER}', '${GOV_ORG}', 'retorno-1862', 'active', '${VERSION}')
      on conflict (id) do nothing;

    -- (b) ficha com turno, para medir a recusa do DELETE direto.
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${GOV_ORG}', 'Contato 1862 A — recusa direta')
      on conflict (id) do nothing;
    insert into public.followup_enrollments
      (id, organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
      values ('${ENROLL}', '${GOV_ORG}', '${POINTER}', '${VERSION}', '${CONTACT}', 'inicio', 'active', now())
      on conflict (id) do nothing;
    insert into public.followup_enrollment_events
      (id, organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
      values ('${EVENTA}', '${GOV_ORG}', '${ENROLL}', 'inicio', 'turn_enqueued', '{}', 'inicio:1')
      on conflict (id) do nothing;
    insert into public.job_queue (id, organization_id, contact_id, kind, payload, status)
      values ('${SHIFT}', '${GOV_ORG}', '${CONTACT}', 'followup_turn',
              '{"followup_enrollment_id": "${ENROLL}", "node_id": "inicio"}', 'pending')
      on conflict (id) do nothing;

    -- (a) a ficha COMPLETA: mensagem, conversa, inscrição, turno e evento.
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT_B}', '${GOV_ORG}', 'Contato 1862 B — sai inteiro')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_B}', '${GOV_ORG}', '${CONTACT_B}', '${GOV_SESSION}', 'open')
      on conflict (id) do nothing;
    insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body)
      values ('${MSG_B}', '${GOV_ORG}', '${CONV_B}', '${GOV_SESSION}', '${CONTACT_B}', 'text', 'inbound', 'historico 1862')
      on conflict (id) do nothing;
    insert into public.followup_enrollments
      (id, organization_id, pointer_id, version_id, contact_id, conversation_id, current_node_id, status, next_eval_at)
      values ('${ENROLL_B}', '${GOV_ORG}', '${POINTER}', '${VERSION}', '${CONTACT_B}', '${CONV_B}', 'inicio', 'active', now())
      on conflict (id) do nothing;
    insert into public.followup_enrollment_events
      (id, organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
      values ('${EVENTB}', '${GOV_ORG}', '${ENROLL_B}', 'inicio', 'turn_enqueued', '{}', 'inicio:1')
      on conflict (id) do nothing;
    insert into public.job_queue (id, organization_id, contact_id, kind, payload, status)
      values ('${SHIFT_B}', '${GOV_ORG}', '${CONTACT_B}', 'followup_turn',
              '{"followup_enrollment_id": "${ENROLL_B}", "node_id": "inicio"}', 'pending')
      on conflict (id) do nothing;

    -- (c) ficha com compromisso de agenda (RESTRICT da 0177) — recusa de OUTRO motivo.
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACTC}', '${GOV_ORG}', 'Contato 1862 C — compromisso na agenda')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_C}', '${GOV_ORG}', '${CONTACTC}', '${GOV_SESSION}', 'open')
      on conflict (id) do nothing;
    insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body)
      values ('${MSG_C}', '${GOV_ORG}', '${CONV_C}', '${GOV_SESSION}', '${CONTACTC}', 'text', 'inbound', 'historico da agenda')
      on conflict (id) do nothing;
    insert into public.calendar_appointments (id, organization_id, contact_id, title, starts_at, ends_at)
      values ('${CALENDAR}', '${GOV_ORG}', '${CONTACTC}', 'Consulta 1862',
              now() + interval '1 day', now() + interval '1 day 1 hour')
      on conflict (id) do nothing;
  `);
}

describe("delete contact with follow-up shift (#1862)", () => {
  beforeAll(() => seed());

  it("(b) DIRECT DELETE of the follow-up turn is still refused for auth.uid()", () => {


    const ofShift = stderrOf(GOV_AGENT_A, `\\set VERBOSITY verbose
delete from public.job_queue where id = '${SHIFT}';`);
    expect(ofShift).toContain("42501");
    expect(ofShift).toContain("permission denied for table job_queue");

    const deleted = lastLine(
      user(
        GOV_AGENT_A,
        `with d as (delete from public.followup_enrollment_events where id = '${EVENTA}' returning 1) select count(*) from d;`,
      ),
    );
    expect(deleted).toBe("0");

    const stepForged = stderrOf(
      GOV_MANAGER,
      `insert into public.followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, idempotency_key)
         values ('${GOV_ORG}', '${ENROLL}', 'inicio', 'turn_enqueued', 'inicio:2');`,
    );
    expect(stepForged).toContain("followup_step_internal");
    expect(
      count(`select count(*) from public.followup_enrollment_events where enrollment_id = '${ENROLL}' and idempotency_key = 'inicio:2'`),
    ).toBe(0);


    expect(count(`select count(*) from public.job_queue where id = '${SHIFT}'`)).toBe(1);
    expect(count(`select count(*) from public.followup_enrollment_events where id = '${EVENTA}'`)).toBe(1);
    expect(count(`select count(*) from public.contacts where id = '${CONTACT}'`)).toBe(1);
  });

  it("(a) the route deletes the ENTIRE record — contact, history and shift disappear together", () => {

    const outside = lastLine(
      user(
        GOV_AGENT_A,
        `select public.${FUNCTION}('${CONTACT_B}', '${GOV_ORG}');`,
      ),
    );
    expect(outside).toBe("t");


    expect(count(`select count(*) from public.contacts where id = '${CONTACT_B}'`)).toBe(0);
    expect(count(`select count(*) from public.messages where id = '${MSG_B}'`)).toBe(0);
    expect(count(`select count(*) from public.conversations where id = '${CONV_B}'`)).toBe(0);
    expect(count(`select count(*) from public.job_queue where id = '${SHIFT_B}'`)).toBe(0);
    expect(count(`select count(*) from public.followup_enrollments where id = '${ENROLL_B}'`)).toBe(0);
    expect(count(`select count(*) from public.followup_enrollment_events where id = '${EVENTB}'`)).toBe(0);


    expect(count(`select count(*) from public.contacts where organization_id = '${GOV_ORG}'`)).toBeGreaterThan(0);
  });

  it("(c) form refused for another reason (agenda commitment) does not receive anything", () => {


    const error = stderrOf(
      GOV_AGENT_A,
      `select public.${FUNCTION}('${CONTACTC}', '${GOV_ORG}');`,
    );
    expect(error).toContain("calendar_appointments");

    expect(count(`select count(*) from public.contacts where id = '${CONTACTC}'`)).toBe(1);
    expect(count(`select count(*) from public.messages where id = '${MSG_C}'`)).toBe(1);
    expect(count(`select count(*) from public.conversations where id = '${CONV_C}'`)).toBe(1);
    expect(count(`select count(*) from public.calendar_appointments where id = '${CALENDAR}'`)).toBe(1);
  });

  it("(a) the function does not reach another organization’s record — the filter belongs to the bank", () => {


    const outside = lastLine(
      user(
        GOV_AGENT_A,
        `select public.${FUNCTION}('${CONTACT}', 'eeeeeeee-0000-4000-8000-000000000099');`,
      ),
    );
    expect(outside).toBe("f");
    expect(count(`select count(*) from public.contacts where id = '${CONTACT}'`)).toBe(1);
  });
});
