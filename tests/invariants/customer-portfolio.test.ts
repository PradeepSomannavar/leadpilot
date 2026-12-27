import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { columnExists, lastLine, sql } from "./gov-helpers";

const ORG = "eeeeeeee-0000-4000-8000-000000000001";
const AGENT = "eeeeeeee-1111-4000-8000-000000000001";
const AGENT_B = "eeeeeeee-1111-4000-8000-000000000002";
const MANAGER = "eeeeeeee-1111-4000-8000-000000000003";
const ONLY_READING = "eeeeeeee-1111-4000-8000-000000000004";
const CAME_OF_TEAM = "eeeeeeee-1111-4000-8000-000000000005";
const PIPELINE = "eeeeeeee-5555-4000-8000-000000000001";
const STAGE = "eeeeeeee-5555-4000-8000-000000000002";

const CONTACTWITHOUTCARTEIRA = "eeeeeeee-3333-4000-8000-000000000001";
const CONTACTDACARTEIRA = "eeeeeeee-3333-4000-8000-000000000002";

const SESSION = "eeeeeeee-4444-4000-8000-000000000001";
const CONVERSATION = "eeeeeeee-4444-4000-8000-000000000002";


function refusalRecording(userId: string, dml: string): string {
  try {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${dml};
    `);
    return "";
  } catch (err) {
    return ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
  }
}

function callsRpc(userId: string, owner: string, contact: string): string {
  try {
    sql(`
      set role service_role;
      select public.fn_definir_carteira_do_cliente('${ORG}', '${userId}', '${contact}', '${owner}', 'manual');
    `);
    return "";
  } catch (err) {
    return ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
  }
}


function ownerOf(contact: string): string {
  const out = sql(`select coalesce(carteira_user_id::text, 'NULL') from public.contacts where id = '${contact}';`);
  return lastLine(out);
}


function isbornDealWithoutOwner(contact: string | null): string {
  const id = randomUUID();
  sql(`
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
      values ('${id}', '${ORG}', '${PIPELINE}', '${STAGE}', 'negocio de carteira', ${contact ? `'${contact}'` : "null"});
  `);
  return lastLine(sql(`select coalesce(owner_user_id::text, 'NULL') from public.crm_leads where id = '${id}';`));
}


function isbornDealWithOwner(contact: string, owner: string): string {
  const id = randomUUID();
  sql(`
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id, owner_user_id, owner_kind)
      values ('${id}', '${ORG}', '${PIPELINE}', '${STAGE}', 'negocio com dono', '${contact}', '${owner}', 'user');
  `);
  return lastLine(sql(`select coalesce(owner_user_id::text, 'NULL') from public.crm_leads where id = '${id}';`));
}

function portfolioOf(contact: string, owner: string): void {


  sql(`
    update public.contacts
       set carteira_user_id = '${owner}', carteira_origem = 'manual', carteira_definida_em = now()
     where id = '${contact}';
  `);
}

describe("customer portfolio (#2591) — owner by contact, notice and new business", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values
        ('${AGENT}', 'carteira-a@invariant.test'),
        ('${AGENT_B}', 'carteira-b@invariant.test'),
        ('${MANAGER}', 'carteira-m@invariant.test'),
        ('${ONLY_READING}', 'carteira-v@invariant.test'),
        ('${CAME_OF_TEAM}', 'carteira-r@invariant.test')
      on conflict (id) do nothing;
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'carteira-inv', 'Carteira Invariant Org', 'Carteira Inv')
        on conflict (id) do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${AGENT}', '${ORG}', 'agent', now()),
        ('${AGENT_B}', '${ORG}', 'agent', now()),
        ('${MANAGER}', '${ORG}', 'manager', now()),
        ('${ONLY_READING}', '${ORG}', 'viewer', now()),
        ('${CAME_OF_TEAM}', '${ORG}', 'agent', now())
      on conflict (user_id, organization_id) do nothing;
      -- Reexecução não pode herdar papel/estado dos testes anteriores.
      update public.user_organizations set role = 'agent', revoked_at = null
        where organization_id = '${ORG}' and user_id in ('${AGENT}', '${AGENT_B}', '${CAME_OF_TEAM}');
      update public.user_organizations set role = 'viewer', revoked_at = null
        where organization_id = '${ORG}' and user_id = '${ONLY_READING}';
      update public.user_organizations set role = 'manager', revoked_at = null
        where organization_id = '${ORG}' and user_id = '${MANAGER}';
      insert into public.contacts (id, organization_id, display_name) values
        ('${CONTACTWITHOUTCARTEIRA}', '${ORG}', 'Contato Sem Carteira'),
        ('${CONTACTDACARTEIRA}', '${ORG}', 'Contato Da Carteira')
      on conflict (id) do nothing;
      update public.contacts
         set carteira_user_id = null, carteira_origem = null, carteira_definida_em = null
       where organization_id = '${ORG}';
      insert into public.crm_pipelines (id, organization_id, name, slug)
        values ('${PIPELINE}', '${ORG}', 'Carteira Invariant', 'carteira-inv')
        on conflict (id) do nothing;
      insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
        values ('${STAGE}', '${ORG}', '${PIPELINE}', 'Novo', 'novo', 9000)
        on conflict (id) do nothing;
    `);
  });

  afterAll(() => {
    sql(`
      delete from public.crm_leads where organization_id = '${ORG}';
      -- #3746: a conversa do caso de posse segura o contato pela FK, então sai
      -- antes dele (e a sessão do canal antes da conversa).
      delete from public.conversations where organization_id = '${ORG}';
      delete from public.channel_sessions where organization_id = '${ORG}';
      delete from public.user_organizations where organization_id = '${ORG}';
      delete from public.crm_stages where organization_id = '${ORG}';
      delete from public.crm_pipelines where organization_id = '${ORG}';
      delete from public.contacts where organization_id = '${ORG}';
      delete from public.organizations where id = '${ORG}';
      delete from auth.users where id in
        ('${AGENT}', '${AGENT_B}', '${MANAGER}', '${ONLY_READING}', '${CAME_OF_TEAM}');
    `);
  });

  it("the owner's column exists and the authenticated SESSION cannot provide a license", () => {
    expect(columnExists("contacts", "carteira_user_id")).toBe(true);
    expect(columnExists("contacts", "carteira_origem")).toBe(true);
    expect(columnExists("contacts", "carteira_definida_em")).toBe(true);

    const toUpdate = refusalRecording(
      AGENT,
      `update public.contacts set carteira_user_id = '${AGENT}' where id = '${CONTACTDACARTEIRA}'`,
    );
    expect(toUpdate).toContain("contacts_carteira_so_pelo_servidor");

    const toInsert = refusalRecording(
      AGENT,
      `insert into public.contacts (id, organization_id, display_name, carteira_user_id)
         values ('${randomUUID()}', '${ORG}', 'Tenta Se Dar Carteira', '${AGENT}')`,
    );
    expect(toInsert).toContain("contacts_carteira_so_pelo_servidor");



    const normal = refusalRecording(
      AGENT,
      `update public.contacts set display_name = 'Contato Da Carteira' where id = '${CONTACTDACARTEIRA}'`,
    );
    expect(normal).toBe("");
    expect(ownerOf(CONTACTDACARTEIRA)).toBe("NULL");
  });

  it("#3746 — the Attendant defines the wallet WITH possession; without possession, refusal", () => {
    const withoutOwnership = callsRpc(AGENT, AGENT, CONTACTWITHOUTCARTEIRA);
    expect(withoutOwnership).toContain("carteira_fora_da_posse");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe("NULL");

    sql(`
      update public.contacts
         set carteira_user_id = null, carteira_origem = null, carteira_definida_em = null
       where id = '${CONTACTWITHOUTCARTEIRA}';
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'carteira-3746', '\\x00'::bytea)
        on conflict (id) do nothing;
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
        values ('${CONVERSATION}', '${ORG}', '${CONTACTWITHOUTCARTEIRA}', '${SESSION}', 'open')
        on conflict (id) do nothing;
      update public.conversations
         set assigned_to_user_id = '${AGENT_B}'
       where id = '${CONVERSATION}';
    `);
    expect(callsRpc(AGENT_B, AGENT_B, CONTACTWITHOUTCARTEIRA)).toBe("");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe(AGENT_B);



    expect(callsRpc(AGENT_B, AGENT, CONTACTWITHOUTCARTEIRA)).toBe("");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe(AGENT);

    sql(`update public.conversations set assigned_to_user_id = '${AGENT_B}' where id = '${CONVERSATION}';`);
    const portfolioOfOther = callsRpc(AGENT_B, AGENT_B, CONTACTWITHOUTCARTEIRA);
    expect(portfolioOfOther).toContain("carteira_permissao_negada");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe(AGENT);



    const onlyReadingActor = callsRpc(ONLY_READING, AGENT_B, CONTACTWITHOUTCARTEIRA);
    expect(onlyReadingActor).toContain("carteira_permissao_negada");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe(AGENT);


    sql(`update public.contacts
            set carteira_user_id = null, carteira_origem = null, carteira_definida_em = null
          where id = '${CONTACTWITHOUTCARTEIRA}';`);
  });

  it("manager+ continues to define no ownership, and an owner who does not count is refused", () => {

    expect(callsRpc(MANAGER, AGENT, CONTACTDACARTEIRA)).toBe("");
    expect(ownerOf(CONTACTDACARTEIRA)).toBe(AGENT);


    const onlyReading = callsRpc(MANAGER, ONLY_READING, CONTACTWITHOUTCARTEIRA);
    expect(onlyReading).toContain("carteira_dono_invalido");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe("NULL");


    sql(`update public.user_organizations set revoked_at = now()
           where organization_id = '${ORG}' and user_id = '${CAME_OF_TEAM}';`);
    const repealed = callsRpc(MANAGER, CAME_OF_TEAM, CONTACTWITHOUTCARTEIRA);
    expect(repealed).toContain("carteira_dono_invalido");
    expect(ownerOf(CONTACTWITHOUTCARTEIRA)).toBe("NULL");
    sql(`update public.user_organizations set revoked_at = null
           where organization_id = '${ORG}' and user_id = '${CAME_OF_TEAM}';`);
  });

  it("the new business without an owner is born with the owner of the contact; the rest continues as always", () => {
    portfolioOf(CONTACTDACARTEIRA, AGENT);


    expect(isbornDealWithoutOwner(CONTACTDACARTEIRA)).toBe(AGENT);


    expect(isbornDealWithoutOwner(CONTACTWITHOUTCARTEIRA)).toBe("NULL");


    expect(isbornDealWithoutOwner(null)).toBe("NULL");


    expect(isbornDealWithOwner(CONTACTDACARTEIRA, AGENT_B)).toBe(AGENT_B);
  });

  it("Owner who became a viewer or left the team no longer counts", () => {

    portfolioOf(CONTACTDACARTEIRA, ONLY_READING);
    expect(isbornDealWithoutOwner(CONTACTDACARTEIRA)).toBe("NULL");


    portfolioOf(CONTACTDACARTEIRA, CAME_OF_TEAM);
    sql(`update public.user_organizations set revoked_at = now()
           where organization_id = '${ORG}' and user_id = '${CAME_OF_TEAM}';`);
    expect(isbornDealWithoutOwner(CONTACTDACARTEIRA)).toBe("NULL");
    sql(`update public.user_organizations set revoked_at = null
           where organization_id = '${ORG}' and user_id = '${CAME_OF_TEAM}';`);


    portfolioOf(CONTACTDACARTEIRA, AGENT);
  });

  it("defining the portfolio adopts, in the same transaction, the open trades WITHOUT owner", () => {


    sql(`update public.contacts
           set carteira_user_id = null, carteira_origem = null, carteira_definida_em = null
         where id = '${CONTACTDACARTEIRA}';`);

    const openWithoutOwner = randomUUID();
    const openWithOwner = randomUUID();
    sql(`
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
        values ('${openWithoutOwner}', '${ORG}', '${PIPELINE}', '${STAGE}', 'aberto sem dono', '${CONTACTDACARTEIRA}'),
               ('${openWithOwner}', '${ORG}', '${PIPELINE}', '${STAGE}', 'aberto com dono', '${CONTACTDACARTEIRA}');
      update public.crm_leads set owner_user_id = '${AGENT_B}', owner_kind = 'user'
        where id = '${openWithOwner}';
    `);

    expect(callsRpc(MANAGER, AGENT, CONTACTDACARTEIRA)).toBe("");
    expect(ownerOf(CONTACTDACARTEIRA)).toBe(AGENT);
    expect(lastLine(sql(`select owner_user_id from public.crm_leads where id = '${openWithoutOwner}';`))).toBe(AGENT);

    expect(lastLine(sql(`select owner_user_id from public.crm_leads where id = '${openWithOwner}';`))).toBe(AGENT_B);
  });
});
