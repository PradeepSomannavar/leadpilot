import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "7f000000-0000-4000-8000-000000003935";
const ADMIN = "7f000000-0000-4000-8000-000000003951";
const ATENDENTE = "7f000000-0000-4000-8000-000000003952";
const SESSAO = "7f000000-0000-4000-8000-000000003953";

/** O celular pessoal da atendente, já gravado em `user_organizations`. */
const NUMERO_DA_EQUIPE = "+5531988883935";
/** O número que recebe os avisos (o da empresa / do plantão). */
const NUMERO_DO_AVISO = "+5531977773935";
/** Um segundo número, para provar que trocar número continua trocando. */
const NUMERO_NOVO = "+5531966663935";

function comoAdmin(): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${ADMIN}"}', false);`;
}

function define(responsaveis: string): string {
  return sql(
    `${comoAdmin()}
     select public.fn_definir_aviso_de_caso(
       '${ORG}', '${SESSAO}', '${NUMERO_DO_AVISO}', null, true, false, false, 'responsavel',
       ${responsaveis}
     );`,
  ).trim();
}

/** O que está GRAVADO no vínculo da atendente agora. */
function numeroGravado(): string {
  return sql(
    `select coalesce(whatsapp_e164, '<null>')
       from public.user_organizations
      where organization_id = '${ORG}' and user_id = '${ATENDENTE}';`,
  );
}

/** Devolve o vínculo ao estado de partida: a atendente com o número gravado. */
function comONumeroGravado(): void {
  sql(`update public.user_organizations
          set whatsapp_e164 = '${NUMERO_DA_EQUIPE}'
        where organization_id = '${ORG}' and user_id = '${ATENDENTE}';`);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',     'aviso-3935-admin@invariant.test'),
      ('${ATENDENTE}', 'aviso-3935-atendente@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'aviso-3935', 'Aviso 3935', 'Aviso 3935')
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at, whatsapp_e164) values
      ('${ADMIN}',     '${ORG}', 'admin', now(), null),
      ('${ATENDENTE}', '${ORG}', 'agent', now(), '${NUMERO_DA_EQUIPE}')
      on conflict do nothing;

    -- DO + exception e não ON CONFLICT: channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSAO}', '${ORG}', 'aviso-3935', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
  `);
});

describe("3935 — o WhatsApp da equipe sobrevive ao salvamento que não o mostrou", () => {
  it("RED do defeito: configurar, remover a configuração e salvar de novo sem os números", () => {
    comONumeroGravado();

    // 1. a instalação configura o aviso — a atendente já tem WhatsApp gravado;
    define(`'[{"user_id":"${ATENDENTE}","whatsapp":"${NUMERO_DA_EQUIPE}"}]'::jsonb`);
    expect(numeroGravado()).toBe(NUMERO_DA_EQUIPE);

    // 2. a pessoa REMOVE a configuração (o `DELETE` da tela #3338);
    sql(`delete from public.config_aviso_de_caso where organization_id = '${ORG}';`);

    define(`'[{"user_id":"${ATENDENTE}"}]'::jsonb`);

    expect(
      numeroGravado(),
      "o salvamento apagou o WhatsApp de quem a tela não mostrou",
    ).toBe(NUMERO_DA_EQUIPE);
  });

  it("o lado oposto: apagar de propósito (`whatsapp: null`) AINDA apaga", () => {
    comONumeroGravado();
    expect(numeroGravado()).toBe(NUMERO_DA_EQUIPE);

    // A pessoa viu o número e limpou o campo: a tela manda `null` e o banco
    // apaga. A correção do #3935 não pode tornar impossível limpar.
    define(`'[{"user_id":"${ATENDENTE}","whatsapp":null}]'::jsonb`);

    expect(numeroGravado()).toBe("<null>");
  });

  it("lista vazia e lista ausente não mexem em ninguém", () => {
    comONumeroGravado();

    // `p_responsaveis` nulo: o corpo nem trouxe a equipe.
    define("null");
    expect(numeroGravado()).toBe(NUMERO_DA_EQUIPE);

    // Lista vazia explícita: nenhum membro mencionado. NÃO é "apaga todos" — é
    // o que a tela manda quando a leitura da equipe falhou (falha aberta).
    define("'[]'::jsonb");
    expect(numeroGravado()).toBe(NUMERO_DA_EQUIPE);
  });

  it("trocar o número continua gravando o número novo", () => {
    comONumeroGravado();

    define(`'[{"user_id":"${ATENDENTE}","whatsapp":"${NUMERO_NOVO}"}]'::jsonb`);

    expect(numeroGravado()).toBe(NUMERO_NOVO);
  });
});
