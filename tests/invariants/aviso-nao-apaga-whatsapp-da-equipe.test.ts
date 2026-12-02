import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "7f000000-0000-4000-8000-000000003935";
const ADMIN = "7f000000-0000-4000-8000-000000003951";
const ATTENDANT = "7f000000-0000-4000-8000-000000003952";
const SESSION = "7f000000-0000-4000-8000-000000003953";


const NUMBER_OF_TEAM = "+5531988883935";

const NUMBER_OF_NOTICE = "+5531977773935";

const NUMBER_NEW = "+5531966663935";

function admin(): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${ADMIN}"}', false);`;
}

function define(assignees: string): string {
  return sql(
    `${admin()}
     select public.fn_definir_aviso_de_caso(
       '${ORG}', '${SESSION}', '${NUMBER_OF_NOTICE}', null, true, false, false, 'responsavel',
       ${assignees}
     );`,
  ).trim();
}


function numberRecorded(): string {
  return sql(
    `select coalesce(whatsapp_e164, '<null>')
       from public.user_organizations
      where organization_id = '${ORG}' and user_id = '${ATTENDANT}';`,
  );
}


function withNumberRecorded(): void {
  sql(`update public.user_organizations
          set whatsapp_e164 = '${NUMBER_OF_TEAM}'
        where organization_id = '${ORG}' and user_id = '${ATTENDANT}';`);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',     'aviso-3935-admin@invariant.test'),
      ('${ATTENDANT}', 'aviso-3935-atendente@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'aviso-3935', 'Aviso 3935', 'Aviso 3935')
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at, whatsapp_e164) values
      ('${ADMIN}',     '${ORG}', 'admin', now(), null),
      ('${ATTENDANT}', '${ORG}', 'agent', now(), '${NUMBER_OF_TEAM}')
      on conflict do nothing;

    -- DO + exception e não ON CONFLICT: channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'aviso-3935', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
  `);
});

describe("3935 — Team WhatsApp survives save that didn't show it", () => {
  it("Default RED: configure, unconfigure and save again without numbers", () => {
    withNumberRecorded();


    define(`'[{"user_id":"${ATTENDANT}","whatsapp":"${NUMBER_OF_TEAM}"}]'::jsonb`);
    expect(numberRecorded()).toBe(NUMBER_OF_TEAM);


    sql(`delete from public.config_aviso_de_caso where organization_id = '${ORG}';`);

    define(`'[{"user_id":"${ATTENDANT}"}]'::jsonb`);

    expect(
      numberRecorded(),
      "o salvamento apagou o WhatsApp de quem a tela não mostrou",
    ).toBe(NUMBER_OF_TEAM);
  });

  it("the opposite side: delete on purpose (`whatsapp: null`) STILL deletes", () => {
    withNumberRecorded();
    expect(numberRecorded()).toBe(NUMBER_OF_TEAM);



    define(`'[{"user_id":"${ATTENDANT}","whatsapp":null}]'::jsonb`);

    expect(numberRecorded()).toBe("<null>");
  });

  it("empty list and absent list don't affect anyone", () => {
    withNumberRecorded();


    define("null");
    expect(numberRecorded()).toBe(NUMBER_OF_TEAM);



    define("'[]'::jsonb");
    expect(numberRecorded()).toBe(NUMBER_OF_TEAM);
  });

  it("Changing the number continues recording the new number", () => {
    withNumberRecorded();

    define(`'[{"user_id":"${ATTENDANT}","whatsapp":"${NUMBER_NEW}"}]'::jsonb`);

    expect(numberRecorded()).toBe(NUMBER_NEW);
  });
});
