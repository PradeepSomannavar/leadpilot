import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";


const ORG = "93908000-0000-4000-8000-000000000001";
const ADMIN = "93908000-1111-4000-8000-000000000001";
const SESSION = "93908000-2222-4000-8000-000000000001";
const TEMPLATE = "93908000-3333-4000-8000-000000000001";
const TYPE = "93908000-4444-4000-8000-000000000001";

function value(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}

function errorOf(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

const CLEANUP = `delete from public.meta_templates
  where organization_id = '${ORG}' and channel_session_id = '${SESSION}' and waba_id <> 'conta-nova';`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${ADMIN}', 'modelo-3908@invariant.test') on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'modelo-3908', 'Modelo 3908', 'Modelo 3908') on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${ADMIN}', '${ORG}', 'admin', now()) on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'modelo-3908', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.meta_templates (id, organization_id, waba_id, name, language, status, components, contract_hash, channel_session_id)
      values ('${TEMPLATE}', '${ORG}', 'conta-velha', 'lembrete_3908', 'pt_BR', 'APPROVED', '[]'::jsonb, '', '${SESSION}')
      on conflict do nothing;
    insert into public.calendar_event_types (id, organization_id, name, slug, duration_minutes, minimum_notice_minutes, service_enabled, booking_mode, reminder_meta_template_id)
      values ('${TYPE}', '${ORG}', 'Consulta 3908', 'consulta-3908', 40, 0, true, 'individual', '${TEMPLATE}')
      on conflict do nothing;
    insert into public.calendar_service_schedule (organization_id, event_type_id, weekday, timing_kind, start_minute)
      values ('${ORG}', '${TYPE}', 2, 'fixed', 840);
    insert into public.calendar_service_professionals values ('${ORG}', '${TYPE}', '${ADMIN}') on conflict do nothing;
  `);
});

describe("cleaning up templates from another account under an active Calendar service", () => {
  it("service whose professional has been revoked: the entire DELETE is refused and the model is left", () => {
    sql(`update public.user_organizations set revoked_at = now()
      where organization_id = '${ORG}' and user_id = '${ADMIN}';`);

    expect(errorOf(CLEANUP)).toContain("service_configuration_invalid");
    expect(value(`select count(*) from public.meta_templates where id = '${TEMPLATE}'`)).toBe("1");
    expect(
      value(`select reminder_meta_template_id from public.calendar_event_types where id = '${TYPE}'`),
    ).toBe(TEMPLATE);
  });

  it("CONTROL: with the service valid, the same DELETE passes and the reminder remains without a model", () => {
    sql(`update public.user_organizations set revoked_at = null
      where organization_id = '${ORG}' and user_id = '${ADMIN}';`);

    sql(CLEANUP);
    expect(value(`select count(*) from public.meta_templates where id = '${TEMPLATE}'`)).toBe("0");
    expect(
      value(`select coalesce(reminder_meta_template_id::text, 'nulo') from public.calendar_event_types where id = '${TYPE}'`),
    ).toBe("nulo");
  });
});
