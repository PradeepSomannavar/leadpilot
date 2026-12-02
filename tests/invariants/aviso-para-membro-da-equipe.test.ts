import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "7f000000-0000-4000-8000-000000003900";
const ADMIN = "7f000000-0000-4000-8000-000000003901";
const ATTENDANT = "7f000000-0000-4000-8000-000000003902";
const REVOKED = "7f000000-0000-4000-8000-000000003903";
const SESSION = "7f000000-0000-4000-8000-000000003904";
const CONTACT = "7f000000-0000-4000-8000-000000003905";
const CONTACTCLIENTE = "7f000000-0000-4000-8000-000000003906";


const NUMERODAMEMBER = "+5531998887777";
const NUMERODAMEMBERWITHOUTNOVE = "+553198887777";

const NUMBER_OF_CUSTOMER = "+5531977776666";

function member(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function define(options: {
  destino: string | null;
  modo: "fixo" | "responsavel";
  confirma?: boolean;
  responsaveis?: Array<{ user_id: string; whatsapp: string }>;
}): string {
  const assignees = options.responsaveis
    ? `'${JSON.stringify(options.responsaveis)}'::jsonb`
    : "null";
  const destination = options.destino === null ? "null" : `'${options.destino}'`;
  return sql(
    `${member(ADMIN)}
     select public.fn_definir_aviso_de_caso(
       '${ORG}', '${SESSION}', ${destination}, null, true,
       ${options.confirma ? "true" : "false"}, false, '${options.modo}', ${assignees}
     );`,
  ).trim();
}

function errorOf(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',     'aviso-3900-admin@invariant.test'),
      ('${ATTENDANT}', 'aviso-3900-atendente@invariant.test'),
      ('${REVOKED}',  'aviso-3900-revogada@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'aviso-3900', 'Aviso 3900', 'Aviso 3900')
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at, whatsapp_e164) values
      ('${ADMIN}',     '${ORG}', 'admin', now(), null),
      ('${ATTENDANT}', '${ORG}', 'agent', now(), '${NUMERODAMEMBER}'),
      ('${REVOKED}',  '${ORG}', 'agent', now(), '${NUMBER_OF_CUSTOMER}')
      on conflict do nothing;
    update public.user_organizations set revoked_at = now()
      where user_id = '${REVOKED}' and organization_id = '${ORG}';

    -- DO + exception e não ON CONFLICT: channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'aviso-3900', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    -- O número da atendente é um CONTATO desta organização: é isso que a
    -- guarda de numero_de_cliente enxerga, e é isso que faz dela "cliente".
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Atendente que viaja', '${NUMERODAMEMBER}')
      on conflict (id) do update set phone_number = excluded.phone_number;
    -- E um cliente que NÃO é da equipe: sem ele, a guarda de cliente comum não
    -- teria sobre o que disparar, e o caso que devia recusar passaria vazio.
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${CONTACTCLIENTE}', '${ORG}', 'Cliente comum', '${NUMBER_OF_CUSTOMER}')
      on conflict (id) do update set phone_number = excluded.phone_number;
  `);
});

describe("3900 — in `responsavel`, the team member who is also a customer", () => {
  it("Defect RED: the destination is a contact, is a member, and the warning PASSES without confirmation", () => {
    const output = define({ destino: NUMERODAMEMBER, modo: "responsavel" });
    expect(output).toContain("trocou_numero");

    expect(output, "a função não disse que o destino é de membro").toMatch(
      /destino_e_de_membro.*t/,
    );
  });

  it("the number does NOT become internal: the recording coexists with the contact from the same phone", () => {
    define({ destino: NUMERODAMEMBER, modo: "responsavel" });
    const stored = sql(
      `select coalesce(telefone_destino, 'nulo') || ' | ' || coalesce(destino_modo, 'nulo')
         from public.config_aviso_de_caso where organization_id = '${ORG}';`,
    ).trim();
    expect(stored).toContain(NUMERODAMEMBER);
    expect(stored).toContain("responsavel");


    const contact = sql(
      `select coalesce(phone_number, 'nulo') from public.contacts where id = '${CONTACT}';`,
    ).trim();
    expect(contact).toBe(NUMERODAMEMBER);
  });

  it("the OTHER spelling of the ninth digit is also recognized as the member", () => {


    const output = define({ destino: NUMERODAMEMBERWITHOUTNOVE, modo: "responsavel" });
    expect(output).toMatch(/destino_e_de_membro.*t/);
  });

  it("first save: number is still in `p_responsaveis`, not in column", () => {
    sql(
      `update public.user_organizations set whatsapp_e164 = null
        where user_id = '${ATTENDANT}' and organization_id = '${ORG}';`,
    );
    try {
      const output = define({
        destino: NUMERODAMEMBER,
        modo: "responsavel",
        responsaveis: [{ user_id: ATTENDANT, whatsapp: NUMERODAMEMBER }],
      });
      expect(output).toMatch(/destino_e_de_membro.*t/);

      const after = sql(
        `select coalesce(whatsapp_e164, 'nulo') from public.user_organizations
          where user_id = '${ATTENDANT}' and organization_id = '${ORG}';`,
      ).trim();
      expect(after).toBe(NUMERODAMEMBER);
    } finally {
      sql(
        `update public.user_organizations set whatsapp_e164 = '${NUMERODAMEMBER}'
          where user_id = '${ATTENDANT}' and organization_id = '${ORG}';`,
      );
    }
  });

  it("REVOKED member does not make an exception — his number does not receive a notification", () => {
    const error = errorOf(() => define({ destino: NUMBER_OF_CUSTOMER, modo: "responsavel" }));
    expect(error, "a exceção valeu para quem saiu da equipe").toMatch(
      /aviso_de_caso_numero_de_cliente/i,
    );
  });
});

describe("3900 — what CANNOT change", () => {
  it("Ordinary client continues to demand confirmation, and refusal does not record anything", () => {
    const error = errorOf(() =>
      define({ destino: NUMBER_OF_CUSTOMER, modo: "responsavel" }),
    );
    expect(error).toMatch(/aviso_de_caso_numero_de_cliente/i);



    const withConfirmation = define({
      destino: NUMBER_OF_CUSTOMER,
      modo: "responsavel",
      confirma: true,
    });
    expect(withConfirmation).toMatch(/destino_e_de_membro.*f/);
    sql(
      `update public.config_aviso_de_caso set telefone_destino = '${NUMERODAMEMBER}'
        where organization_id = '${ORG}';`,
    );
  });

  it("`fixo` does not change: contact number continues to require confirmation", () => {


    const error = errorOf(() => define({ destino: NUMERODAMEMBER, modo: "fixo" }));
    expect(error).toMatch(/aviso_de_caso_numero_de_cliente/i);
    sql(
      `update public.config_aviso_de_caso set telefone_destino = '${NUMERODAMEMBER}'
        where organization_id = '${ORG}';`,
    );
  });
});
