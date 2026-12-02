import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_VIEWER, lastLine, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";


const CONTACT = "eeeeeeee-3333-4000-8000-000000000001";
const CONVERSATION = "eeeeeeee-4444-4000-8000-000000000001";
const PIPELINE = "eeeeeeee-5555-4000-8000-000000000001";
const STAGE = "eeeeeeee-5555-4000-8000-000000000002";

const DEAL = "eeeeeeee-6666-4000-8000-000000000001";

const NEGOCIOWITHOUTCONTACT = "eeeeeeee-6666-4000-8000-000000000002";


const ORG_B = "eeeeeeee-0000-4000-8000-0000000000b2";
const CONTACT_B = "eeeeeeee-3333-4000-8000-0000000000b1";
const PIPELINE_B = "eeeeeeee-5555-4000-8000-0000000000b1";
const STAGEB = "eeeeeeee-5555-4000-8000-0000000000b2";
const DEAL_B = "eeeeeeee-6666-4000-8000-0000000000b1";

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${GOV_ORG}', 'Etapa parada #4018')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      select '${CONVERSATION}', '${GOV_ORG}', '${CONTACT}', s.id, 'open'
        from public.channel_sessions s
       where s.organization_id = '${GOV_ORG}' and s.archived_at is null
       order by s.created_at limit 1
      on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${PIPELINE}', '${GOV_ORG}', 'Funil #4018', 'funil-4018')
      on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${STAGE}', '${GOV_ORG}', '${PIPELINE}', 'Parado há 3 dias', 'parado-4018', 1000)
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title)
      values ('${DEAL}', '${GOV_ORG}', '${PIPELINE}', '${STAGE}', '${CONTACT}', 'Negócio #4018')
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title)
      values ('${NEGOCIOWITHOUTCONTACT}', '${GOV_ORG}', '${PIPELINE}', '${STAGE}', null, 'Negócio sem contato #4018')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_B}', 'etapa-parada-4018-b', 'Org B #4018', 'Org B #4018')
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT_B}', '${ORG_B}', 'Contato da vizinha #4018')
      on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${PIPELINE_B}', '${ORG_B}', 'Funil da vizinha', 'funil-vizinha-4018')
      on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${STAGEB}', '${ORG_B}', '${PIPELINE_B}', 'Parado', 'parado-vizinha-4018', 1000)
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title)
      values ('${DEAL_B}', '${ORG_B}', '${PIPELINE_B}', '${STAGEB}', '${CONTACT_B}', 'Negócio da vizinha')
      on conflict do nothing;
  `);
});


function issueWithoutOrigin(
  type: string,
  kind: string,
  id: string,
  org: string,
  payload: Record<string, unknown> = {},
): string {
  return lastLine(
    sql(
      `select public.emit_event('${type}','${kind}','${id}'::uuid,'${JSON.stringify(payload)}'::jsonb,'{}'::jsonb,'${org}'::uuid);`,
    ),
  );
}


function stampOf(eventId: string): Record<string, unknown> {
  const raw = lastLine(
    sql(`select coalesce(payload->'service_origin','{}'::jsonb)::text from public.event_log where id = '${eventId}';`),
  );
  return JSON.parse(raw) as Record<string, unknown>;
}


function pair(type: string, kind: string, id: string, org = GOV_ORG): { suportado: boolean; contact_id: string | null } {
  return JSON.parse(
    lastLine(
      sql(`select row_to_json(t) from (select suportado, contact_id from public.fn_service_event_contact(
         '${org}'::uuid, '${type}', '${kind}', '${id}'::uuid)) t;`),
    ),
  ) as { suportado: boolean; contact_id: string | null };
}

function errorOf(command: string): string {
  return lastLine(
    sql(`
      create temp table erro_4018(codigo text);
      do $erro$ begin
        begin
          ${command}
          insert into erro_4018 values ('NENHUM');
        exception when others then
          insert into erro_4018 values (sqlstate || ':' || sqlerrm);
        end;
      end $erro$;
      select codigo from erro_4018;
    `),
  );
}

describe("9206 — lead.stage_stale reaches origin (#4018)", () => {
  it("issued without origin (like scan cron), the server stamps it and the border resolves the conversation", () => {
    const eventId = issueWithoutOrigin("lead.stage_stale", "crm_lead", DEAL, GOV_ORG, {
      rule_id: "eeeeeeee-1111-4000-8000-000000000001",
      dias: 3,
      ancora: "2026-11-01T12:00:00Z",
      etapa_desde: "2026-11-01T12:00:00Z",
    });


    expect(pair("lead.stage_stale", "crm_lead", DEAL), "o par novo não foi reconhecido").toEqual({
      suportado: true,
      contact_id: CONTACT,
    });


    const timestamp = stampOf(eventId);
    expect(timestamp.kind, "o emit_event não carimbou o par novo").toBe("command");
    const observed = timestamp.observed as Record<string, unknown> | undefined;
    expect(observed?.organization_id).toBe(GOV_ORG);
    expect(observed?.contact_id).toBe(CONTACT);
    const destinations = (observed?.destinations ?? []) as Array<{ observed?: { conversation_id?: string } }>;
    expect(
      destinations.some((d) => d.observed?.conversation_id === CONVERSATION),
      "o carimbo não aponta a conversa do contato",
    ).toBe(true);


    const boundary = JSON.parse(
      lastLine(
        sql(`select public.fn_service_event_origin('${GOV_ORG}'::uuid,'${eventId}'::uuid,'${CONTACT}'::uuid,null);`),
      ),
    ) as { conversation_id?: string };
    expect(boundary.conversation_id).toBe(CONVERSATION);
  });

  it("OPPOSITE SIDE (a): the trigger that ALREADY worked (lead.date_field_due) continues to reach the origin", () => {
    const eventId = issueWithoutOrigin("lead.date_field_due", "crm_lead", DEAL, GOV_ORG, {
      campo: "data_inicio",
      dias: 1,
    });
    expect(pair("lead.date_field_due", "crm_lead", DEAL).suportado).toBe(true);
    expect(stampOf(eventId).kind).toBe("command");
    const boundary = JSON.parse(
      lastLine(
        sql(`select public.fn_service_event_origin('${GOV_ORG}'::uuid,'${eventId}'::uuid,'${CONTACT}'::uuid,null);`),
      ),
    ) as { conversation_id?: string };
    expect(boundary.conversation_id).toBe(CONVERSATION);


    expect(pair("contact.birthday", "contact", CONTACT).suportado).toBe(true);
    expect(pair("contact.phone_added", "contact", CONTACT).suportado).toBe(true);
    expect(pair("lead.created", "crm_lead", DEAL).suportado).toBe(true);
  });

  it("OPPOSITE SIDE (b): trigger genuinely outside the border remains refused with PT409, and without stamp", () => {


    expect(pair("lead.silent_for", "crm_lead", DEAL).suportado).toBe(false);

    expect(pair("lead.won", "lead", DEAL).suportado).toBe(false);

    const silencioso = issueWithoutOrigin("lead.silent_for", "crm_lead", DEAL, GOV_ORG, { dias: 7 });
    expect(stampOf(silencioso), "o tipo fora da lista passou a ser carimbado").toEqual({});

    const error = errorOf(
      `perform public.fn_service_event_origin('${GOV_ORG}'::uuid,'${silencioso}'::uuid,'${CONTACT}'::uuid,null);`,
    );
    expect(error).toBe("PT409:service_event_origin_unsupported");
  });

  it("OPPOSITE SIDE (c): event whose business has no contact continues as today — without stamp", () => {
    expect(pair("lead.stage_stale", "crm_lead", NEGOCIOWITHOUTCONTACT)).toEqual({
      suportado: true,
      contact_id: null,
    });
    const eventId = issueWithoutOrigin("lead.stage_stale", "crm_lead", NEGOCIOWITHOUTCONTACT, GOV_ORG, { dias: 3 });
    expect(stampOf(eventId), "evento sem contato ganhou carimbo").toEqual({});
  });

  it("OPPOSITE SIDE (d): event from another organization will not be accepted", () => {

    const eventB = issueWithoutOrigin("lead.stage_stale", "crm_lead", DEAL_B, ORG_B, { dias: 3 });
    expect(stampOf(eventB).kind).toBe("command");
    expect(pair("lead.stage_stale", "crm_lead", DEAL_B, ORG_B)).toEqual({
      suportado: true,
      contact_id: CONTACT_B,
    });


    const error = errorOf(
      `perform public.fn_service_event_origin('${GOV_ORG}'::uuid,'${eventB}'::uuid,'${CONTACT}'::uuid,null);`,
    );
    expect(error).toBe("P0002:service_event_not_found");



    expect(pair("lead.stage_stale", "crm_lead", DEAL_B, GOV_ORG)).toEqual({
      suportado: true,
      contact_id: null,
    });
    const crossed = issueWithoutOrigin("lead.stage_stale", "crm_lead", DEAL_B, GOV_ORG, { dias: 3 });
    expect(stampOf(crossed), "carimbou contato de outra organização").toEqual({});
  });
});

describe("9206 — lead.stage_stale is from the server (#4018)", () => {
  it("a viewer does NOT emit lead.stage_stale — 42501 reserved_message_received", () => {
    let error: string | null = null;
    try {
      sql(`
        begin;
        set local role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true) is not null;
        select public.emit_event('lead.stage_stale', 'crm_lead', '${DEAL}'::uuid,
          '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);
        rollback;`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "um viewer emitiu lead.stage_stale SEM erro").not.toBeNull();
    expect(error).toContain("reserved_message_received");
  });

  it("CONTROL: SAME viewer emits an unreserved type", () => {


    const output = sql(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true) is not null;
      select 'EMITIU:' || public.emit_event('lead.stage_changed', 'crm_lead', '${DEAL}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid);
      rollback;`);
    expect(output).toContain("EMITIU:");
  });
});
