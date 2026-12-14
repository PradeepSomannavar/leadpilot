import type { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/cadencias/[id]/inscricoes/route";
import { DELETE } from "@/app/api/v1/cadencias/[id]/inscricoes/[inscricaoId]/route";
import { POST as DESCADASTRAR } from "@/app/api/v1/webhooks/cadencia-descadastro/[token]/route";
import { signCadenceLink } from "@/lib/cadences/token";
import { countAs, GOV_AGENT_A, GOV_AGENT_B, GOV_CONTACT_2, GOV_CONTACT_3, GOV_MANAGER, GOV_ORG, GOV_PIPELINE, GOV_STAGE, lastLine, seedGov, sql } from "./gov-helpers";
import { adminOnConnection, newCadenceConnection, sessionOnConnection } from "../support/cadences-pg";

const state = vi.hoisted(() => ({ admin: null as unknown, sessao: null as unknown, usuario: "" }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => state.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.sessao }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: async () => ({ ok: true, user: { id: state.usuario, idioma: "pt-BR" }, org: { orgId: "cccccccc-0000-4000-8000-000000000001", role: "agent" } }) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: async () => true }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/rate-limit", () => ({ tokenFailureLimited: async () => false, recordTokenFailure: async () => undefined }));

const CAD = "ca173802-0000-4000-8000-000000000001";
const LEAD = "ca173802-0000-4000-8000-0000000000a1";
const LEAD_B = "ca173802-0000-4000-8000-0000000000b1";
const admin = newCadenceConnection(); const session = newCadenceConnection();

const n = (query: string) => Number(sql(query));
function enroll(lead: string): string {
  return sql(`select public.fn_cadencia_inscrever('${GOV_ORG}','${CAD}','${lead}','${GOV_MANAGER}',false)->>'id';`);
}
function tryEnroll(lead: string): string {
  try { return enroll(lead); } catch (error) { return String((error as { stderr?: string }).stderr ?? error); }
}
function request(body: unknown) {
  return new Request("http://synthetic.test/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as NextRequest;
}

beforeAll(async () => {
  vi.stubEnv("INTERNAL_SECRET", "segredo-sintetico-do-descadastro");
  seedGov();
  sql(`select public.fn_cadencias_provisionar();
    insert into public.modulos_instalados(modulo,estado) values('cadencias','ativo') on conflict(modulo) do update set estado='ativo';
    update public.organizations set settings='{"cadencias":{"enabled":true},"visibility_mode":"own"}'::jsonb where id='${GOV_ORG}';
    update public.contacts set email=id||'@synthetic.test' where id in ('${GOV_CONTACT_2}','${GOV_CONTACT_3}');
    insert into public.crm_leads(id,organization_id,pipeline_id,stage_id,contact_id,title,owner_user_id) values
      ('${LEAD}','${GOV_ORG}','${GOV_PIPELINE}','${GOV_STAGE}','${GOV_CONTACT_2}','Negócio de A','${GOV_AGENT_A}'),
      ('${LEAD_B}','${GOV_ORG}','${GOV_PIPELINE}','${GOV_STAGE}','${GOV_CONTACT_3}','Negócio de B','${GOV_AGENT_B}');
    insert into public.email_cadences(id,organization_id,name,status) values('${CAD}','${GOV_ORG}','Sequência sintética','ativa');`);
  await admin.connect(); await session.connect();
  state.admin = adminOnConnection(admin);
  state.sessao = sessionOnConnection(session, () => state.usuario);
});
afterAll(async () => { await admin.end(); await session.end(); vi.unstubAllEnvs(); });

const ID = (suffix: string) => `ca173802-0000-4000-8000-${suffix.padStart(12, "0")}`;
function contact(id: string, email: string) {
  sql(`insert into public.contacts(id,organization_id,display_name,email) values('${id}','${GOV_ORG}','Pessoa sintética','${email}');`);
}
function deal(id: string, owner: string) {
  sql(`insert into public.crm_leads(id,organization_id,pipeline_id,stage_id,contact_id,title) values('${id}','${GOV_ORG}','${GOV_PIPELINE}','${GOV_STAGE}','${owner}','Negócio sintético');`);
}

function reserve(enrollment: string): string {
  return lastLine(sql(`update public.email_cadence_enrollments set processamento_id=gen_random_uuid(),envio_pendente_passo_id=null where id='${enrollment}';
    select public.fn_cadencia_reservar_destinatario('${GOV_ORG}','${enrollment}',(select processamento_id from public.email_cadence_enrollments where id='${enrollment}'),'email-1')->>'destinatario_id';`));
}
function tryReserve(enrollment: string): string {
  try { return reserve(enrollment); } catch (error) { return String((error as { stderr?: string }).stderr ?? error); }
}
function unsubscribe(recipient: string): string {
  return sql(`select public.fn_cadencia_descadastrar('${recipient}')->>'suprimido_agora'`);
}
const suprimidoByAddress = (email: string) =>
  n(`select count(*) from public.email_cadence_suppressions where organization_id='${GOV_ORG}' and email_hash=public.fn_cadencia_hash_do_email('${GOV_ORG}','${email}')`);
async function click(recipient: string) {
  const token = signCadenceLink({ destinatario_id: recipient }, "descadastro");
  return DESCADASTRAR(new Request("http://synthetic.test/api", { method: "POST" }) as NextRequest, { params: Promise.resolve({ token }) });
}

describe("registration routes check whether the session sees the business (agent, 'own' mode)", () => {
  it("register colleague's business: 404 and nothing recorded; own business: 201", async () => {
    state.usuario = GOV_AGENT_A;
    const alheio = await POST(request({ lead_id: LEAD_B }), { params: Promise.resolve({ id: CAD }) });
    expect(alheio.status).toBe(404);
    expect(n(`select count(*) from public.email_cadence_enrollments where lead_id='${LEAD_B}'`)).toBe(0);
    expect(n(`select count(*) from public.email_cadence_events where lead_id='${LEAD_B}'`)).toBe(0);

    const own = await POST(request({ lead_id: LEAD }), { params: Promise.resolve({ id: CAD }) });
    expect(own.status).toBe(201);
    expect(n(`select count(*) from public.email_cadence_enrollments where lead_id='${LEAD}' and status='ativa'`)).toBe(1);
  });

  it("remove business registration from colleague: 404 and nothing recorded; own: 200", async () => {
    const insB = enroll(LEAD_B);
    const insLocal = sql(`select id from public.email_cadence_enrollments where lead_id='${LEAD}'`);
    state.usuario = GOV_AGENT_A;
    const other = await DELETE(new Request("http://synthetic.test/api", { method: "DELETE" }), { params: Promise.resolve({ id: CAD, inscricaoId: insB }) });
    expect(other.status).toBe(404);
    expect(sql(`select status from public.email_cadence_enrollments where id='${insB}'`)).toBe("ativa");
    expect(n(`select count(*) from public.email_cadence_events where enrollment_id='${insB}' and tipo='parada'`)).toBe(0);

    const own = await DELETE(new Request("http://synthetic.test/api", { method: "DELETE" }), { params: Promise.resolve({ id: CAD, inscricaoId: insLocal }) });
    expect(own.status).toBe(200);
    expect(sql(`select status||':'||motivo_parada from public.email_cadence_enrollments where id='${insLocal}'`)).toBe("parada:manual");
  });
});

describe("reading of registrations and events follows the visibility of the business", () => {
  it("each agent only reads the lines of their own business; the manager reads both", () => {
    for (const table of ["email_cadence_enrollments", "email_cadence_events"]) {
      const from = (lead: string) => `select count(*) from public.${table} where lead_id='${lead}';`;
      expect(n(from(LEAD)), `${table}: a fixture precisa de linha de A`).toBeGreaterThan(0);
      expect(n(from(LEAD_B)), `${table}: a fixture precisa de linha de B`).toBeGreaterThan(0);
      expect(countAs(GOV_AGENT_A, from(LEAD)), `${table}: A lê o próprio`).toBe(n(from(LEAD)));
      expect(countAs(GOV_AGENT_A, from(LEAD_B)), `${table}: A não lê o de B`).toBe(0);
      expect(countAs(GOV_AGENT_B, from(LEAD_B)), `${table}: B lê o próprio`).toBe(n(from(LEAD_B)));
      expect(countAs(GOV_AGENT_B, from(LEAD)), `${table}: B não lê o de A`).toBe(0);
      expect(countAs(GOV_MANAGER, `select count(*) from public.${table} where lead_id in ('${LEAD}','${LEAD_B}');`)).toBe(n(from(LEAD)) + n(from(LEAD_B)));
    }
  });

  it("suppression and recipient are server-only: RLS on and no session privileges", () => {
    for (const table of ["email_cadence_suppressions", "email_cadence_recipients"]) {
      expect(sql(`select relrowsecurity::text from pg_class where oid='public.${table}'::regclass`)).toBe("true");
      for (const role of ["anon", "authenticated"]) {
        expect(sql(`select has_table_privilege('${role}','public.${table}','select,insert,update,delete')::text`), `${table}/${role}`).toBe("false");
      }
    }
  });
});

describe("unsubscribing is valid for the address and contact, and the link resolves to the recipient of the shipment", () => {
  it("P6: business deleted before click — the link records the deletion and re-registration is refused; control: non-existent recipient does not claim success", async () => {
    const ins = sql(`select id from public.email_cadence_enrollments where lead_id='${LEAD_B}'`);
    const recipient = reserve(ins);
    sql(`delete from public.crm_leads where id='${LEAD_B}';`);
    expect(n(`select count(*) from public.email_cadence_enrollments where contact_id='${GOV_CONTACT_3}'`), "a inscrição caiu com o negócio").toBe(0);

    const response = await click(recipient);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("You'll no longer receive");
    expect(sql(`select count(*)||':'||min(origem) from public.email_cadence_suppressions where organization_id='${GOV_ORG}' and contact_id='${GOV_CONTACT_3}'
      and email_hash=public.fn_cadencia_hash_do_email('${GOV_ORG}',(select email from public.contacts where id='${GOV_CONTACT_3}'))`)).toBe("1:link");

    const newValue = ID("b2");
    deal(newValue, GOV_CONTACT_3);
    expect(tryEnroll(newValue)).toContain("cadencia_descadastrado");

    sql(`delete from public.email_cadences where id='${CAD}';
      insert into public.email_cadences(id,organization_id,name,status) values('${CAD}','${GOV_ORG}','Sequência sintética','ativa');`);
    expect(tryEnroll(newValue)).toContain("cadencia_descadastrado");
    expect(n(`select count(*) from public.email_cadence_enrollments where contact_id='${GOV_CONTACT_3}'`)).toBe(0);

    const before = n(`select count(*) from public.email_cadence_suppressions`);
    const nonexistent = await click(ID("ff"));
    expect(nonexistent.status).toBe(404);
    expect(await nonexistent.text()).not.toContain("You'll no longer receive");
    expect(n(`select count(*) from public.email_cadence_suppressions`)).toBe(before);
  });

  it("control: contact without unsubscribe subscribe normally", () => {
    expect(tryEnroll(LEAD).length).toBe(36);
  });

  it("P1: contact deleted by route does not lead to deletion — the same address in a new contact is rejected; control: another address subscribes", () => {
    contact(ID("1001"), "p1@synthetic.test"); deal(ID("1101"), ID("1001"));
    expect(unsubscribe(reserve(enroll(ID("1101"))))).toBe("true");
    sql(`select public.fn_apagar_contato_com_historico('${ID("1001")}','${GOV_ORG}');`);
    expect(n(`select count(*) from public.contacts where id='${ID("1001")}'`), "o contato saiu").toBe(0);
    expect(n(`select count(*) from public.email_cadence_suppressions where organization_id='${GOV_ORG}' and contact_id is null
      and email_hash=public.fn_cadencia_hash_do_email('${GOV_ORG}','p1@synthetic.test')`)).toBe(1);

    contact(ID("1002"), "P1@Synthetic.TEST"); deal(ID("1102"), ID("1002"));
    expect(tryEnroll(ID("1102"))).toContain("cadencia_descadastrado");

    contact(ID("1003"), "p1-outro@synthetic.test"); deal(ID("1103"), ID("1003"));
    expect(tryEnroll(ID("1103")).length).toBe(36);
  });

  it("P2: merger — the address of the person absorbed is only on the tombstone and remains suppressed; control: another address subscribes", () => {
    contact(ID("2001"), "p2@synthetic.test"); deal(ID("2101"), ID("2001"));
    contact(ID("2002"), "p2-principal@synthetic.test");
    expect(unsubscribe(reserve(enroll(ID("2101"))))).toBe("true");
    sql(`select public.fn_mesclar_contatos('${GOV_ORG}','${ID("2002")}',array['${ID("2001")}']::uuid[]);`);
    expect(sql(`select email||':'||(is_merged_into is not null)::text from public.contacts where id='${ID("2001")}'`), "o endereço ficou na lápide").toBe("p2@synthetic.test:true");
    expect(sql(`select email from public.contacts where id='${ID("2002")}'`), "o principal manteve o próprio endereço").toBe("p2-principal@synthetic.test");

    contact(ID("2003"), "p2@synthetic.test"); deal(ID("2103"), ID("2003"));
    expect(tryEnroll(ID("2103"))).toContain("cadencia_descadastrado");

    contact(ID("2004"), "p2-outro@synthetic.test"); deal(ID("2104"), ID("2004"));
    expect(tryEnroll(ID("2104")).length).toBe(36);
  });

  it("P3: email exchange — the contact is still rejected by the pointer, the old address by the hash, upon registration and reservation; control: clean address sign up and reserve", () => {
    contact(ID("3001"), "p3@synthetic.test"); deal(ID("3101"), ID("3001"));
    contact(ID("3002"), "p3-e@synthetic.test"); deal(ID("3102"), ID("3002"));
    const activeOfE = enroll(ID("3102"));
    expect(unsubscribe(reserve(enroll(ID("3101"))))).toBe("true");

    sql(`update public.contacts set email='p3-novo@synthetic.test' where id='${ID("3001")}';`);
    deal(ID("3103"), ID("3001"));
    expect(tryEnroll(ID("3103")), "o mesmo contato, com e-mail novo").toContain("cadencia_descadastrado");

    sql(`insert into public.email_cadence_enrollments(organization_id,cadence_id,lead_id,contact_id) values('${GOV_ORG}','${CAD}','${ID("3103")}','${ID("3001")}');`);
    expect(tryReserve(sql(`select id from public.email_cadence_enrollments where lead_id='${ID("3103")}'`))).toContain("cadencia_descadastrado");


    sql(`update public.contacts set email='p3@synthetic.test' where id='${ID("3002")}';`);
    expect(tryReserve(activeOfE)).toContain("cadencia_descadastrado");
    deal(ID("3104"), ID("3002"));
    expect(tryEnroll(ID("3104"))).toContain("cadencia_descadastrado");

    contact(ID("3003"), "p3-f@synthetic.test"); deal(ID("3105"), ID("3003"));
    expect(tryReserve(enroll(ID("3105"))).length).toBe(36);
  });

  it("backfill: legacy unsubscription upon registration becomes suppression with the email hash, suppression without hash gains the hash, only once; control: registration without unsubscribe does not become suppression", () => {
    contact(ID("4001"), "backfill-sem-hash@synthetic.test");
    sql(`delete from public.email_cadence_suppressions where contact_id='${GOV_CONTACT_2}';
      insert into public.email_cadence_suppressions(organization_id,contact_id,origem) values('${GOV_ORG}','${ID("4001")}','link');
      update public.email_cadence_enrollments set status='parada',motivo_parada='descadastro' where lead_id='${LEAD}';
      select public.fn_cadencias_provisionar(); select public.fn_cadencias_provisionar();`);
    expect(sql(`select count(*)||':'||min(origem) from public.email_cadence_suppressions where organization_id='${GOV_ORG}' and contact_id='${GOV_CONTACT_2}'
      and email_hash=public.fn_cadencia_hash_do_email('${GOV_ORG}',(select email from public.contacts where id='${GOV_CONTACT_2}'))`)).toBe("1:backfill");
    expect(sql(`select count(*)||':'||count(email_hash) from public.email_cadence_suppressions where contact_id='${ID("4001")}'`)).toBe("1:1");
    expect(suprimidoByAddress("backfill-sem-hash@synthetic.test")).toBe(1);
    expect(n(`select count(*) from public.email_cadence_suppressions where contact_id='${ID("1003")}'`), "o contato de controle do P1 segue inscrito, sem supressão").toBe(0);
  });
});

describe("the current address of the deleted contact is hashed: the pointer disappears when the contact is deleted", () => {
  it("R7: unsubscribes with a, the operator switches to b and deletes the contact — b in new contact is rejected; control: another address subscribes", () => {
    contact(ID("7001"), "r7-a@synthetic.test"); deal(ID("7101"), ID("7001"));
    expect(unsubscribe(reserve(enroll(ID("7101"))))).toBe("true");
    sql(`update public.contacts set email='r7-b@synthetic.test' where id='${ID("7001")}';`);
    expect(suprimidoByAddress("r7-b@synthetic.test"), "a troca grava o hash do endereço novo").toBe(1);
    deal(ID("7102"), ID("7001"));
    expect(tryEnroll(ID("7102")), "o mesmo contato, com b").toContain("cadencia_descadastrado");

    sql(`select public.fn_apagar_contato_com_historico('${ID("7001")}','${GOV_ORG}');`);
    expect(n(`select count(*) from public.contacts where id='${ID("7001")}'`), "o contato saiu").toBe(0);
    contact(ID("7002"), "R7-B@synthetic.test"); deal(ID("7103"), ID("7002"));
    expect(tryEnroll(ID("7103"))).toContain("cadencia_descadastrado");

    contact(ID("7003"), "r7-c@synthetic.test"); deal(ID("7104"), ID("7003"));
    expect(tryEnroll(ID("7104")).length).toBe(36);
  });

  it("R8: change from a to b BEFORE the click, contact deleted — b and a in new contact are rejected; control: changing contacts without unsubscribing does not record anything", async () => {
    contact(ID("8001"), "r8-a@synthetic.test"); deal(ID("8101"), ID("8001"));
    const recipient = reserve(enroll(ID("8101")));
    sql(`update public.contacts set email='r8-b@synthetic.test' where id='${ID("8001")}';`);
    expect(suprimidoByAddress("r8-b@synthetic.test"), "sem descadastro, a troca não suprime").toBe(0);

    const response = await click(recipient);
    expect(response.status).toBe(200);
    expect(suprimidoByAddress("r8-a@synthetic.test"), "o endereço que recebeu").toBe(1);
    expect(suprimidoByAddress("r8-b@synthetic.test"), "o endereço atual").toBe(1);
    expect(n(`select count(*) from public.email_cadence_suppressions where contact_id='${ID("8001")}'`)).toBe(2);
    expect(unsubscribe(recipient), "clique repetido não grava de novo").toBe("false");

    sql(`select public.fn_apagar_contato_com_historico('${ID("8001")}','${GOV_ORG}');`);
    contact(ID("8002"), "r8-b@synthetic.test"); deal(ID("8102"), ID("8002"));
    expect(tryEnroll(ID("8102"))).toContain("cadencia_descadastrado");
    contact(ID("8003"), "r8-a@synthetic.test"); deal(ID("8103"), ID("8003"));
    expect(tryEnroll(ID("8103"))).toContain("cadencia_descadastrado");

    contact(ID("8004"), "r8-c@synthetic.test"); deal(ID("8104"), ID("8004"));
    expect(tryEnroll(ID("8104")).length).toBe(36);
  });

  it("delete: suppression only by the pointer (the form without hash that the scheme supports) — deleting the contact records the hash of the current address; control: before deleting, the address did not have a hash", () => {
    contact(ID("9001"), "r9@synthetic.test");
    sql(`insert into public.email_cadence_suppressions(organization_id,contact_id,origem) values('${GOV_ORG}','${ID("9001")}','link');`);
    expect(suprimidoByAddress("r9@synthetic.test")).toBe(0);

    sql(`delete from public.contacts where id='${ID("9001")}';`);
    expect(sql(`select count(*)||':'||count(contact_id)||':'||min(origem) from public.email_cadence_suppressions where organization_id='${GOV_ORG}'
      and email_hash=public.fn_cadencia_hash_do_email('${GOV_ORG}','r9@synthetic.test')`)).toBe("1:0:link");
    contact(ID("9003"), "r9@synthetic.test"); deal(ID("9103"), ID("9003"));
    expect(tryEnroll(ID("9103"))).toContain("cadencia_descadastrado");

    contact(ID("9004"), "r9-outro@synthetic.test"); deal(ID("9104"), ID("9004"));
    expect(tryEnroll(ID("9104")).length).toBe(36);
  });

  it("control: deleting the organization with contact suppressed deletes everything in a cascade, without the write orphan trigger", () => {
    const other = ID("9e01"), person = ID("9e02");
    sql(`insert into public.organizations(id,slug,legal_name,display_name) values('${other}','cadencias-r9e','Outra R9','Outra R9');
      insert into public.contacts(id,organization_id,display_name,email) values('${person}','${other}','Pessoa','r9e@synthetic.test');
      insert into public.email_cadence_suppressions(organization_id,email_hash,contact_id,origem)
        values('${other}',public.fn_cadencia_hash_do_email('${other}','r9e-antigo@synthetic.test'),'${person}','link');
      delete from public.organizations where id='${other}';`);
    expect(n(`select count(*) from public.email_cadence_suppressions where organization_id='${other}'`)).toBe(0);
  });
});
