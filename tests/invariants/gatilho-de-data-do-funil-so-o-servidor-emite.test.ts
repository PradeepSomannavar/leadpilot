import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_ORG, GOV_PIPELINE, GOV_STAGE, GOV_VIEWER, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";


const CONTACT = "cccccccc-3333-4000-8000-000000003286";
const DEAL = "cccccccc-6666-4000-8000-000000003286";

function issue(role: "viewer" | "service_role", type: string, kind: string, id: string): string {
  const session =
    role === "viewer"
      ? `set local role authenticated;
         select set_config('request.jwt.claims', '{"sub":"${GOV_VIEWER}"}', true) is not null;`
      : `set local role service_role;`;
  return `
    \\set VERBOSITY verbose
    begin;
    ${session}
    select set_config('t3286.id', public.emit_event('${type}', '${kind}', '${id}'::uuid,
      '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}'::uuid)::text, true) is not null;
    select 'CARIMBO:' || (payload ? 'service_origin')::text
      from public.event_log where id = current_setting('t3286.id')::uuid;
    rollback;`;
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${CONTACT}', '${GOV_ORG}', 'Data do funil #3286', '+5511999993286')
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title)
      values ('${DEAL}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${CONTACT}', 'Negócio #3286')
      on conflict do nothing;
  `);
});

describe("0743 — emit_event reserves lead.date_field_due to server", () => {
  it("a viewer does NOT emit lead.date_field_due — 42501", () => {
    let error: string | null = null;
    try {
      sql(issue("viewer", "lead.date_field_due", "crm_lead", DEAL));
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "um viewer emitiu lead.date_field_due SEM erro").not.toBeNull();
    expect(error).toContain("42501");
    expect(error).toContain("reserved_message_received");
  });

  it("CONTROL: SAME viewer emits an unreserved type", () => {


    expect(sql(issue("viewer", "contact.tag_added", "contact", GOV_CONTACT_1))).toContain("CARIMBO:");
  });

  it("the server (service_role, like cron) issues lead.date_field_due and the event is born with origin", () => {
    expect(sql(issue("service_role", "lead.date_field_due", "crm_lead", DEAL))).toContain(
      "CARIMBO:true",
    );
  });
});
